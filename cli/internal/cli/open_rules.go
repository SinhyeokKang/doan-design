package cli

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"path/filepath"
	"regexp"
	"strings"
	"unicode/utf8"

	"github.com/SinhyeokKang/doan-design/cli/internal/canvas"
	"github.com/SinhyeokKang/doan-design/cli/internal/check"
	"github.com/SinhyeokKang/doan-design/cli/internal/export"
	"github.com/SinhyeokKang/doan-design/cli/internal/formats"
	"github.com/SinhyeokKang/doan-design/cli/internal/repo"
)

// openFrameMax and the control-character rule below are the frame limits of app-socket.v4.schema.json,
// which the app applies again; a test reads the schema's maxLength.
const openFrameMax = 200

// openTarget is what the reply is read against: the resolved canvas the request named, and the document for v16.
type openTarget struct {
	root, path string
	frame      *string
	doc        *check.Doc
}

// openDocPath is app-socket.v15's docPath; a listed path outside it, such as one with a colon, cannot be sent.
var openDocPath = regexp.MustCompile(`^(?:(?:[^/\\:.\x00-\x1f\x7f][^/\\:\x00-\x1f\x7f]*|\.[^/\\:.\x00-\x1f\x7f][^/\\:\x00-\x1f\x7f]*|\.\.[^/\\:\x00-\x1f\x7f]+)/)*(?:[^/\\:.\x00-\x1f\x7f][^/\\:\x00-\x1f\x7f]*|\.[^/\\:.\x00-\x1f\x7f][^/\\:\x00-\x1f\x7f]*|\.\.[^/\\:\x00-\x1f\x7f]+)$`)

// openDoc finds --doc among the documents the canvas attaches, as doan ls lists them. The path takes the canvas
// argument's forms: repo-relative or absolute, links resolved, a source's virtual path included.
func openDoc(r repo.Repository, canvasPath string, docs []string) (*check.Doc, *Error) {
	if len(docs) > 1 {
		return nil, usageError("open takes one --doc")
	}
	arg := docs[0]
	if filepath.Ext(arg) != ".md" {
		return nil, usageError("--doc takes the path of a .md document the canvas attaches: " + arg)
	}
	resolver := repo.NewSourceResolver(r.Root, r.Sources)
	p, inside, err := checkCSSPath(r.Root, resolver, arg)
	if err != nil {
		return nil, internal(err)
	}
	if !inside {
		return nil, usageError("--doc takes a path inside the repo: " + arg)
	}
	src, _, err := export.ReadFileBounded(r.Root, canvasPath, export.MaxBytes)
	if errors.Is(err, export.ErrOverLimit) {
		return nil, prototypeFailure("canvas_unreadable", "The canvas "+canvasPath+" is over "+export.FormatSize(export.MaxBytes))
	} else if err != nil {
		return nil, internal(err)
	}
	model, err := canvas.ParseListing(canvasPath, src)
	if err != nil {
		return nil, openFailure("canvas_unreadable", "Doan could not parse the canvas "+canvasPath)
	}
	scope, err := repo.Scope(r.Root, r.Config)
	if err != nil {
		return nil, internal(err)
	}
	served := append(scope, resolver.SourceScope()...)
	attached, err := newDocReader(r.Root, resolver, func(p string) bool { return repo.Served(p, served) }).canvasDocs(model)
	if err != nil {
		return nil, internal(err)
	}
	for _, d := range attached {
		if d.Path == p && !d.Duplicate {
			if !openDocPath.MatchString(d.Path) {
				return nil, usageError("Doan cannot open the document " + d.Path + ": its path has a colon, a backslash or a control character")
			}
			return &d, nil
		}
	}
	return nil, &Error{Code: "doc_not_found", Message: canvasPath + " does not attach the document " + p,
		NextSteps: []string{"Run `doan ls --json` and pass a path from that canvas's `docs`"}}
}

// openInput takes the positional arguments and every --frame given; --frame may appear once, and --prototype
// needs it.
func openInput(args, frames []string, prototype bool) (string, *string, *Error) {
	if len(args) != 1 {
		return "", nil, usageError("Expected open <canvas path> [--frame <id> [--prototype]]")
	}
	if len(frames) > 1 {
		return "", nil, usageError("open takes one --frame")
	}
	if len(frames) == 0 {
		if prototype {
			return "", nil, usageError("--prototype needs --frame <id>")
		}
		return args[0], nil, nil
	}
	if failure := checkFrame(frames[0]); failure != nil {
		return "", nil, failure
	}
	return args[0], &frames[0], nil
}

func checkFrame(frame string) *Error {
	if frame == "" {
		return usageError("--frame needs a frame id; leave it out to open the canvas only")
	}
	if utf8.RuneCountInString(frame) > openFrameMax {
		return usageError("--frame is longer than 200 characters")
	}
	for _, r := range frame {
		if r < 0x20 || r == 0x7f {
			return usageError("--frame must not contain control characters")
		}
	}
	return nil
}

// openRequest builds the v4 request, without the token, for a canvas path already resolved inside root.
func openRequest(root, resolved string, frame *string) (map[string]any, *Error) {
	if !workCanvasPath.MatchString(resolved) {
		return nil, usageError(workPathError(resolved))
	}
	request := map[string]any{"v": 4, "root": root, "path": resolved}
	if frame != nil {
		if failure := checkFrame(*frame); failure != nil {
			return nil, failure
		}
		request["frame"] = *frame
	}
	return request, nil
}

// openDocText follows openText for v16: the panel shows the document, or the app no longer lists it.
func openDocText(doc check.Doc, found string) string {
	if found == "shown" {
		return ", showing the document " + doc.Title
	}
	return "; the document " + doc.Path + " is no longer attached, so the document panel was left as it was"
}

// openFailure builds message-adjacent guidance in Go per code; the app's own wording is not reused.
func openFailure(code, message string) *Error {
	steps := map[string][]string{
		"app_not_running":       unreachableSteps("`doan open`"),
		"app_launch_failed":     unreachableSteps("`doan open`"),
		"app_protocol_mismatch": {"Ask the user to update Doan and the doan CLI to matching versions"},
		"project_not_open":      notOpenSteps(", then to ask again"),
		"canvas_not_found":      {"Tell the user Doan could not find that canvas; check the path with `doan ls`"},
		"busy":                  {"Tell the user what Doan is waiting for (see the message) and ask them to finish it; run `doan open` again only when they ask again"},
	}[code]
	return &Error{Code: code, Message: message, NextSteps: steps}
}

// openReply turns one v4 reply line into the command result. not_ready comes back as a failure with that code, the signal
// to ask again; launchable is true when the reply means the runtime file outlived its app.
func openReply(line []byte, target openTarget, secrets []string) (map[string]any, *Error, bool) {
	version, validate := 4, formats.ValidateOpenResponse
	if target.doc != nil {
		version, validate = 16, formats.ValidateOpenV16Response
	}
	obj, mismatch, e := decodeOpenReply(line, float64(version))
	if e != nil {
		return nil, internal(e), false
	}
	if mismatch {
		if target.doc != nil {
			// An earlier app answers v16 with its v1 bad_request: it has no document panel.
			return nil, openFailure("app_protocol_mismatch", "This Doan cannot open documents; it answered with another protocol version"), false
		}
		return nil, openFailure("app_protocol_mismatch", "Doan answered with another protocol version"), false
	}
	if validate(obj) != nil {
		return nil, internal(fmt.Errorf("Doan sent a response that does not match app-socket v%d", version)), false
	}
	if !withoutSecrets(obj, secrets) {
		return nil, internal(errors.New("Doan sent a response that names its runtime token or file")), false
	}
	if obj["ok"] == true {
		// The app answers none exactly when no frame was asked; any other fit would make the JSON result and the
		// line a person reads disagree about what opened.
		if (obj["frame"] == "none") != (target.frame == nil) {
			return nil, internal(errors.New("Doan sent a frame result that does not fit the request")), false
		}
		reply := map[string]any{"opened": true, "frame": obj["frame"]}
		if target.doc != nil {
			reply["doc"] = obj["doc"]
		}
		return reply, nil, false
	}
	reply := obj["error"].(map[string]any)
	message, _ := reply["message"].(string)
	switch code := reply["code"].(string); code {
	case "bad_token":
		// The runtime file outlived the app that wrote it; a new app has another token.
		return nil, openFailure("app_not_running", "Doan rejected the token in its runtime file"), true
	case "bad_request":
		return nil, malformedReply("request", target.path), false
	case "not_ready":
		return nil, &Error{Code: "not_ready", Message: "Doan is still starting"}, false
	case "project_not_open":
		return nil, openFailure(code, notOpenMessage(target.root)), false
	case "canvas_not_found":
		return nil, openFailure(code, "Doan has no canvas "+target.path+" in "+quoteName(filepath.Base(target.root))), false
	default:
		// busy: the app names what blocks, and its text is the only part that varies.
		if strings.TrimSpace(message) == "" {
			message = "Doan cannot open a canvas right now"
		}
		return nil, openFailure(code, message), false
	}
}

// malformedReply reports an app's bad_request. For a canvas in a subfolder it names a possible cause only: a Doan from
// before subfolders speaks the same socket version and refuses that path, but the CLI cannot read the app's version.
func malformedReply(request, path string) *Error {
	failure := internal(errors.New("Doan rejected the " + request + " as malformed"))
	if strings.Count(path, "/") > 2 {
		failure.NextSteps = []string{"Ask the user to check that Doan and the doan CLI are on matching versions: Doan versions released before subfolder support refuse canvases in subfolders"}
	}
	return failure
}

func quoteName(s string) string { return `"` + s + `"` }

// notOpenMessage names the whole root, not its base name: another checkout or worktree of a saved project has the
// same folder name and differs only in its path, and Doan answers project_not_open for it too (ARCHITECTURE §12).
func notOpenMessage(root string) string {
	return "Doan does not have the folder " + quoteName(root) + " open"
}

// notOpenSteps is the project_not_open guidance open and open --prototype share; after follows adding the folder.
// The second step is conditional: the CLI cannot tell a folder never added from another checkout of an added one.
func notOpenSteps(after string) []string {
	return []string{
		"Tell the user Doan does not have the folder at the path in the message open and ask them to add that path in Doan (File > Add Projects…)" + after,
		"If they say Doan already has a project with this name, ask them to compare its path (Project Settings shows it) with the path in the message: a different path is another checkout or worktree, so add this path too or work in the folder Doan has open",
	}
}

// decodeOpenReply reads exactly one JSON object; any numeric v other than version, including an older app's v1
// bad_request, is another protocol.
func decodeOpenReply(line []byte, version float64) (obj map[string]any, mismatch bool, err error) {
	decoder := json.NewDecoder(bytes.NewReader(line))
	decoder.UseNumber()
	var value, extra any
	if decoder.Decode(&value) != nil || decoder.Decode(&extra) != io.EOF {
		return nil, false, errors.New("Doan sent a response that is not one JSON value")
	}
	obj, ok := value.(map[string]any)
	if !ok {
		return nil, false, errors.New("Doan sent a response that is not a JSON object")
	}
	if n, ok := obj["v"].(json.Number); ok {
		if v, e := n.Float64(); e != nil || v != version {
			return obj, true, nil
		}
		obj["v"] = version
	}
	return obj, false, nil
}
