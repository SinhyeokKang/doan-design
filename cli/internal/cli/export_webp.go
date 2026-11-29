package cli

import (
	"bytes"
	"encoding/base64"
	"encoding/binary"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"path/filepath"
	"strings"
	"time"
	"unicode/utf16"
	"unicode/utf8"

	"github.com/SinhyeokKang/doan-design/cli/internal/canvas"
	"github.com/SinhyeokKang/doan-design/cli/internal/formats"
)

// renderChunk is the raw size of a full v10 chunk: maxLength / 4 * 3 of app-socket.v10's chunk data.
const renderChunk = 46080

// renderWait stops polling a little after the app's 30 s render job limit; renderPoll paces the status requests.
const (
	renderWait = 35 * time.Second
	renderPoll = 250 * time.Millisecond
)

// renderIDMax is in UTF-16 units: the app caps frame and element ids there, unlike the schema's code points.
const renderIDMax = 200

const renderSideLimit = "8,191 CSS px"

// exportSpec is what export's arguments ask for; kind is "frame" or "element" when id names a target.
type exportSpec struct {
	arg, kind, id   string
	prototype, webp bool
}

// exportArgs takes the positional arguments, -o, every --frame and --element, --prototype and --webp. --frame alone
// means nothing for a whole-canvas export; refusing it keeps an agent from believing it exported one frame.
func exportArgs(args []string, output string, frames, elements []string, prototype, webp bool) (exportSpec, *Error) {
	if len(args) != 1 {
		return exportSpec{}, usageError("export takes one canvas path")
	}
	if output == "" {
		return exportSpec{}, usageError("export needs -o <file>")
	}
	if len(frames) > 1 {
		return exportSpec{}, usageError("export takes one --frame")
	}
	if len(elements) > 1 {
		return exportSpec{}, usageError("export takes one --element")
	}
	spec := exportSpec{arg: args[0], prototype: prototype, webp: webp}
	if webp {
		switch {
		case prototype:
			return exportSpec{}, usageError("--webp and --prototype do not go together: --prototype writes an HTML file, --webp an image")
		case len(frames)+len(elements) == 0:
			return exportSpec{}, usageError("--webp needs --frame <id> or --element <doan-id>")
		case len(frames) == 1 && len(elements) == 1:
			return exportSpec{}, usageError("--webp takes --frame or --element, not both")
		case len(frames) == 1:
			if failure := checkFrame(frames[0]); failure != nil {
				return exportSpec{}, failure
			}
			spec.kind, spec.id = "frame", frames[0]
		default:
			if failure := checkElement(elements[0]); failure != nil {
				return exportSpec{}, failure
			}
			spec.kind, spec.id = "element", elements[0]
		}
		return spec, nil
	}
	if len(elements) == 1 {
		return exportSpec{}, usageError("--element needs --webp")
	}
	if len(frames) == 0 {
		if prototype {
			return exportSpec{}, usageError("--prototype needs --frame <id>")
		}
		return spec, nil
	}
	if !prototype {
		return exportSpec{}, usageError("--frame needs --prototype or --webp in export; leave it out to export the whole canvas")
	}
	if failure := checkFrame(frames[0]); failure != nil {
		return exportSpec{}, failure
	}
	spec.kind, spec.id = "frame", frames[0]
	return spec, nil
}

// checkElement holds --element to the bounds checkFrame holds --frame to: the schema's targetId.
func checkElement(id string) *Error {
	if id == "" {
		return usageError("--element needs a data-doan-id")
	}
	if utf8.RuneCountInString(id) > openFrameMax {
		return usageError("--element is longer than 200 characters")
	}
	for _, r := range id {
		if r < 0x20 || r == 0x7f {
			return usageError("--element must not contain control characters")
		}
	}
	return nil
}

// webpTarget judges the target in the file before the app is asked: written there exactly once (outside <template>),
// so one a script adds is not found. The app looks for it again in the canvas it loads (target_not_found).
func webpTarget(model canvas.Canvas, kind, id, path string) *Error {
	count := 0
	if kind == "frame" {
		for _, f := range model.Frames {
			if f.ID == id {
				count++
			}
		}
	} else {
		for _, d := range model.DoanIDs {
			if d == id {
				count++
			}
		}
	}
	long := len(utf16.Encode([]rune(id))) > renderIDMax
	if kind == "frame" {
		steps := []string{"Check the frame id in the canvas file: Doan exports only a frame written there on exactly one `data-doan-frame` element, not one a script adds"}
		switch {
		case long:
			return &Error{Code: "frame_not_found", Message: "Frame id " + id + " in " + path + " is longer than 200 UTF-16 units, which Doan cannot render", NextSteps: steps}
		case count > 1:
			return &Error{Code: "frame_not_found", Message: "More than one frame has the id " + id + " in " + path, NextSteps: steps}
		case count == 0:
			return &Error{Code: "frame_not_found", Message: "No frame " + id + " in " + path, NextSteps: steps}
		}
		return nil
	}
	steps := []string{"Pass a `data-doan-id` written once in the canvas file, not one a script adds; if the element has no `data-doan-id`, ask the user before adding one"}
	switch {
	case long:
		return &Error{Code: "element_not_found", Message: "Element id " + id + " in " + path + " is longer than 200 UTF-16 units, which Doan cannot render", NextSteps: steps}
	case count > 1:
		return &Error{Code: "element_not_found", Message: "More than one element has data-doan-id " + id + " in " + path, NextSteps: steps}
	case count == 0:
		return &Error{Code: "element_not_found", Message: "No element with data-doan-id " + id + " in " + path, NextSteps: steps}
	}
	return nil
}

// renderTarget is what v10 requests carry and replies are read against.
type renderTarget struct{ root, path, kind, id string }

func (t renderTarget) label() string { return t.kind + " " + t.id }

// renderStartRequest builds the v10 start request without the token, which exchange adds.
func renderStartRequest(t renderTarget) (map[string]any, *Error) {
	if !workCanvasPath.MatchString(t.path) {
		return nil, usageError(workPathError(t.path))
	}
	return map[string]any{"v": 10, "op": "start", "root": t.root, "path": t.path, t.kind: t.id}, nil
}

// renderAnswer is one successful v10 reply: requestID for start, done and bytes for status, data for read.
type renderAnswer struct {
	requestID string
	done      bool
	bytes     int64
	data      []byte
}

// renderFailure builds the guidance per code in Go; busy, target_too_large and render_failed keep the app's message.
// No step runs `doan open`: export never starts the app.
func renderFailure(code, message string) *Error {
	again := "then run the same `doan export` again"
	steps := map[string][]string{
		"app_not_running":       unreachableSteps("`doan export`"),
		"app_protocol_mismatch": {"Ask the user to update Doan and the doan CLI to matching versions"},
		"project_not_open":      notOpenSteps(", then to ask again"),
		"busy":                  {"Wait a few seconds, " + again + "; if it stays busy, tell the user what Doan is waiting for (see the message)"},
		"canvas_not_found":      {"Tell the user Doan could not find that canvas; check the path with `doan ls`, and run `doan check` in case two canvases share its id"},
		"target_not_found":      {"The id is in the file but not in the canvas Doan loaded: a script may remove or replace it. Tell the user; export a target the file draws as written"},
		"target_empty":          {"Tell the user the target has no width or height when the canvas loads (hidden or empty); export a visible frame or element"},
		"target_too_large":      {"Tell the user each side of the target must be " + renderSideLimit + " or less; export a smaller frame or element inside it"},
		"render_failed":         {"Run `doan check --json` and fix errors, " + again + " once; if it fails again, tell the user Doan could not render the canvas (see the message)"},
		"result_expired":        {"Doan dropped the image before it was read, for example after a restart; " + again},
	}[code]
	return &Error{Code: code, Message: message, NextSteps: steps}
}

// renderReply turns one v10 reply line to an op ("start", "status" or "read" at offset) into an answer. Any other
// numeric v, an earlier app's v1 bad_request included, is another protocol, and the reply must be one the op can get.
func renderReply(line []byte, op string, offset int64, target renderTarget, secrets []string) (renderAnswer, *Error) {
	decoder := json.NewDecoder(bytes.NewReader(line))
	decoder.UseNumber()
	var value, extra any
	if decoder.Decode(&value) != nil || decoder.Decode(&extra) != io.EOF {
		return renderAnswer{}, internal(errors.New("Doan sent a response that is not one JSON value"))
	}
	obj, ok := value.(map[string]any)
	if !ok {
		return renderAnswer{}, internal(errors.New("Doan sent a response that is not a JSON object"))
	}
	if n, ok := obj["v"].(json.Number); ok {
		if v, err := n.Float64(); err != nil || v != 10 {
			return renderAnswer{}, renderFailure("app_protocol_mismatch", "Doan answered with another protocol version")
		}
		obj["v"] = float64(10)
	}
	if formats.ValidateRenderResponse(obj) != nil {
		return renderAnswer{}, internal(errors.New("Doan sent a response that does not match app-socket v10"))
	}
	if !withoutSecrets(obj, secrets) {
		return renderAnswer{}, internal(errors.New("Doan sent a response that names its runtime token or file"))
	}
	if obj["ok"] == false {
		return renderAnswer{}, renderRefusal(obj["error"].(map[string]any), target)
	}
	mismatch := internal(fmt.Errorf("Doan sent a reply that does not answer a %s request", op))
	switch op {
	case "start":
		if id, ok := obj["requestId"].(string); ok {
			return renderAnswer{requestID: id}, nil
		}
	case "status":
		switch obj["state"] {
		case "pending":
			return renderAnswer{}, nil
		case "done":
			total, err := obj["bytes"].(json.Number).Int64()
			if err != nil {
				return renderAnswer{}, internal(errors.New("Doan sent a size that is not a whole number"))
			}
			return renderAnswer{done: true, bytes: total}, nil
		}
	case "read":
		data, ok := obj["data"].(string)
		if !ok {
			return renderAnswer{}, mismatch
		}
		if at, err := obj["offset"].(json.Number).Int64(); err != nil || at != offset {
			return renderAnswer{}, internal(errors.New("Doan sent a chunk at another offset"))
		}
		decoded, err := base64.StdEncoding.DecodeString(data)
		if err != nil {
			return renderAnswer{}, internal(errors.New("Doan sent a chunk that is not base64"))
		}
		return renderAnswer{data: decoded}, nil
	}
	return renderAnswer{}, mismatch
}

func renderRefusal(reply map[string]any, target renderTarget) *Error {
	message, _ := reply["message"].(string)
	keep := func(fallback string) string {
		if strings.TrimSpace(message) == "" {
			return fallback
		}
		return message
	}
	switch code := reply["code"].(string); code {
	case "bad_token":
		// The runtime file outlived the app that wrote it; v10 takes a conversation's token too, so this is no refusal.
		return renderFailure("app_not_running", "Doan rejected the token in its runtime file")
	case "bad_request":
		return internal(errors.New("Doan rejected the render request as malformed"))
	case "project_not_open":
		return renderFailure(code, notOpenMessage(target.root))
	case "canvas_not_found":
		return renderFailure(code, "Doan has no canvas "+target.path+" in "+quoteName(filepath.Base(target.root)))
	case "target_not_found":
		return renderFailure(code, "Doan found no "+target.label()+" in the canvas it loaded from "+target.path)
	case "target_empty":
		return renderFailure(code, "The "+target.label()+" in "+target.path+" has no width or height")
	case "target_too_large":
		return renderFailure(code, keep("The "+target.label()+" in "+target.path+" is larger than "+renderSideLimit+" on a side"))
	case "render_failed":
		return renderFailure(code, keep("Doan could not render "+target.path))
	case "result_expired":
		return renderFailure(code, "Doan no longer has the image of the "+target.label())
	default:
		// busy: the app names what blocks, and its text is the only part that varies.
		return renderFailure(code, keep("Doan cannot render right now"))
	}
}

// awaitRender asks status until the result is done, a refusal comes, or renderWait passes; a silent pending never
// holds the command longer.
func awaitRender(now func() time.Time, sleep func(time.Duration), status func() (renderAnswer, *Error)) (int64, *Error) {
	deadline := now().Add(renderWait)
	for {
		answer, failure := status()
		if failure != nil {
			return 0, failure
		}
		if answer.done {
			return answer.bytes, nil
		}
		if !now().Before(deadline) {
			return 0, renderFailure("render_failed", fmt.Sprintf("Doan did not finish the image within %d seconds", int(renderWait/time.Second)))
		}
		sleep(renderPoll)
	}
}

// collectRender reads the result in order: every chunk but the last is full, together they are exactly total bytes,
// and the bytes are a WebP file whose RIFF size matches.
func collectRender(total int64, read func(offset int64) (renderAnswer, *Error)) ([]byte, *Error) {
	var data []byte
	for offset := int64(0); offset < total; {
		answer, failure := read(offset)
		if failure != nil {
			return nil, failure
		}
		if want := min(renderChunk, total-offset); int64(len(answer.data)) != want {
			return nil, internal(fmt.Errorf("Doan sent %d bytes at offset %d; want %d", len(answer.data), offset, want))
		}
		data = append(data, answer.data...)
		offset += int64(len(answer.data))
	}
	if len(data) < 12 || string(data[:4]) != "RIFF" || string(data[8:12]) != "WEBP" || int64(binary.LittleEndian.Uint32(data[4:8])) != int64(len(data))-8 {
		return nil, internal(errors.New("Doan sent bytes that are not a WebP image"))
	}
	return data, nil
}

// renderWebP asks the running app for the target's image over app-socket v10. Each exchange has its own deadline;
// the app is never started.
func renderWebP(ctx Context, target renderTarget) ([]byte, *Error) {
	start, failure := renderStartRequest(target)
	if failure != nil {
		return nil, failure
	}
	ask := func(request map[string]any, op string, offset int64) (renderAnswer, *Error) {
		line, token, failure, _ := exchange(ctx, request, ctx.Now().Add(activeTimeout), renderFailure)
		if failure != nil {
			return renderAnswer{}, failure
		}
		return renderReply(line, op, offset, target, []string{token, ctx.RuntimePath})
	}
	started, failure := ask(start, "start", 0)
	if failure != nil {
		return nil, failure
	}
	id := started.requestID
	total, failure := awaitRender(ctx.Now, ctx.Sleep, func() (renderAnswer, *Error) {
		return ask(map[string]any{"v": 10, "op": "status", "requestId": id}, "status", 0)
	})
	if failure != nil {
		return nil, failure
	}
	return collectRender(total, func(offset int64) (renderAnswer, *Error) {
		return ask(map[string]any{"v": 10, "op": "read", "requestId": id, "offset": offset}, "read", offset)
	})
}
