package cli

import (
	"bufio"
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"os"
	"strings"
	"time"

	"github.com/SinhyeokKang/doan-design/cli/internal/formats"
)

// One budget covers dial, write and read, so an app that accepts but never answers still ends the command.
const activeTimeout = 2 * time.Second

// The app's LINE_LIMIT (app/src/main/runtime.ts), the socket's one line cap; line_limit_test.go reads it.
const maxResponseLine = 64 << 10

// The app writes about 200 bytes; the cap keeps a device like /dev/zero from filling memory.
const maxRuntimeFile = 64 << 10

type runtimeFile struct{ Socket, Token string }

func appError(code, message string) *Error {
	steps := map[string][]string{
		// A sandbox can deny the socket even while the app is running.
		"app_not_running":       {"Ask the user to open Doan", "If Doan is open, a sandbox may block this shell from its socket: run `doan` outside the sandbox or request approval; Codex sessions started after Doan opens may run `doan` by name outside the sandbox; restart earlier sessions", "If it still fails with Doan open, ask the user to open Doan from Applications and check Settings… > About"},
		"app_protocol_mismatch": {"Ask the user to update Doan and the doan CLI to matching versions"},
		"project_not_open":      notOpenSteps(", then to ask again"),
	}[code]
	return &Error{Code: code, Message: message, NextSteps: steps}
}

// decodeVersionedFor reads exactly one JSON object and normalizes a numeric v, so want.0 reads as want and any
// other number is a version mismatch regardless of the rest of the shape.
func decodeVersionedFor(data []byte, want float64) (map[string]any, bool, error) {
	decoder := json.NewDecoder(bytes.NewReader(data))
	decoder.UseNumber()
	var value any
	if e := decoder.Decode(&value); e != nil {
		return nil, false, e
	}
	var extra any
	if e := decoder.Decode(&extra); e != io.EOF {
		return nil, false, errors.New("trailing data")
	}
	obj, ok := value.(map[string]any)
	if !ok {
		return nil, false, errors.New("not an object")
	}
	if n, ok := obj["v"].(json.Number); ok {
		v, e := n.Float64()
		if e != nil || v != want {
			return obj, true, nil
		}
		obj["v"] = v
	}
	return obj, false, nil
}

func decodeVersioned(data []byte) (map[string]any, bool, error) {
	return decodeVersionedFor(data, 1)
}

func readRuntime(data []byte) (runtimeFile, string) {
	obj, mismatch, e := decodeVersioned(data)
	if mismatch {
		return runtimeFile{}, "app_protocol_mismatch"
	}
	if e != nil || formats.ValidateRuntimeFile(obj) != nil {
		return runtimeFile{}, "app_not_running"
	}
	return runtimeFile{Socket: obj["socket"].(string), Token: obj["token"].(string)}, ""
}

// readResponse returns the selection without its root, which only travels on the wire; root names the folder in
// project_not_open.
func readResponse(line []byte, root string) (map[string]any, *Error) {
	obj, mismatch, e := decodeVersioned(line)
	if mismatch {
		return nil, appError("app_protocol_mismatch", "Doan answered with another protocol version")
	}
	if e != nil {
		return nil, internal(errors.New("Doan sent a response that is not a JSON object"))
	}
	if e := formats.ValidateSocketResponse(obj); e != nil {
		return nil, internal(errors.New("Doan sent a response that does not match app-socket v1"))
	}
	if obj["ok"] == false {
		switch obj["error"].(map[string]any)["code"] {
		case "bad_token":
			// The runtime file outlived the app that wrote it; a new app has another token.
			return nil, appError("app_not_running", "Doan rejected the token in its runtime file")
		case "project_not_open":
			return nil, appError("project_not_open", notOpenMessage(root))
		default:
			return nil, internal(errors.New("Doan rejected the request as malformed"))
		}
	}
	selection, ok := obj["result"].(map[string]any)["selection"].(map[string]any)
	if !ok {
		return nil, nil
	}
	delete(selection, "root")
	return selection, nil
}

// activeReply is a v14 or v15 active result: the ordered selections (nil when empty), any omitted count, and for v15
// the shown document (nil for a folded panel) when hasDoc.
type activeReply struct {
	selections []any
	omitted    int
	doc        any
	hasDoc     bool
}

// readResponseActive reads an app-socket v14 or v15 active reply.
func readResponseActive(line []byte, root string, version int) (activeReply, *Error) {
	validate := formats.ValidateActiveV14Response
	if version == 15 {
		validate = formats.ValidateActiveV15Response
	}
	obj, mismatch, e := decodeVersionedFor(line, float64(version))
	if mismatch {
		return activeReply{}, appError("app_protocol_mismatch", "Doan answered with another protocol version")
	}
	if e != nil {
		return activeReply{}, internal(errors.New("Doan sent a response that is not a JSON object"))
	}
	if e := validate(obj); e != nil {
		return activeReply{}, internal(fmt.Errorf("Doan sent a response that does not match app-socket v%d", version))
	}
	if obj["ok"] == false {
		switch obj["error"].(map[string]any)["code"] {
		case "bad_token":
			return activeReply{}, appError("app_not_running", "Doan rejected the token in its runtime file")
		case "project_not_open":
			return activeReply{}, appError("project_not_open", notOpenMessage(root))
		default:
			return activeReply{}, internal(errors.New("Doan rejected the request as malformed"))
		}
	}
	res := obj["result"].(map[string]any)
	reply := activeReply{}
	// The app leaves doc out when the shown canvas belongs to another root, so it is not this repository's.
	reply.doc, reply.hasDoc = res["doc"]
	selections, ok := res["selections"].([]any)
	if !ok {
		return reply, nil
	}
	reply.selections = selections
	if n, ok := res["omitted"].(json.Number); ok {
		if v, err := n.Int64(); err == nil && v > 0 {
			reply.omitted = int(v)
		}
	}
	return reply, nil
}

func activeRequestLine(ctx Context, rt runtimeFile, root string, v int, deadline time.Time) ([]byte, *Error) {
	conn, e := ctx.Dial(rt.Socket, deadline)
	if e != nil {
		return nil, appError("app_not_running", "Cannot connect to Doan: "+e.Error())
	}
	defer conn.Close()
	if e := conn.SetDeadline(deadline); e != nil {
		return nil, internal(e)
	}
	request, e := json.Marshal(map[string]any{"v": v, "token": rt.Token, "root": root})
	if e != nil {
		return nil, internal(e)
	}
	if _, e := conn.Write(append(request, '\n')); e != nil {
		return nil, appError("app_not_running", "Cannot send to Doan: "+e.Error())
	}
	return readLine(conn)
}

func formatSelectionItem(item map[string]any) string {
	canvas, _ := item["canvas"].(map[string]any)
	path, _ := canvas["path"].(string)
	var parts []string
	if frame, ok := item["frame"].(map[string]any); ok {
		if id, _ := frame["id"].(string); id != "" {
			parts = append(parts, "frame: "+id)
		}
	}
	if el, ok := item["element"].(map[string]any); ok {
		if id, _ := el["doanId"].(string); id != "" {
			parts = append(parts, "element: "+id)
		} else if sel, _ := el["selector"].(string); sel != "" {
			parts = append(parts, "element: "+sel)
		}
	}
	if len(parts) == 0 {
		return "- " + path
	}
	return fmt.Sprintf("- %s (%s)", path, strings.Join(parts, ", "))
}

func activeText(selections []any, selection map[string]any, omitted int, doc any) string {
	text := selectionText(selections, selection, omitted)
	if d, ok := doc.(map[string]any); ok {
		text += fmt.Sprintf("\nViewing document: %s (%s)", d["title"], d["path"])
	}
	return text
}

func selectionText(selections []any, selection map[string]any, omitted int) string {
	items := selections
	if len(items) == 0 && selection != nil {
		items = []any{selection}
	}
	if len(items) == 0 {
		return "No active selection"
	}
	lines := make([]string, 0, len(items)+1)
	header := fmt.Sprintf("%d selected", len(items)+omitted)
	if omitted > 0 {
		header = fmt.Sprintf("%d selected (%d more not shown)", len(items)+omitted, omitted)
	}
	lines = append(lines, header)
	for _, raw := range items {
		if item, ok := raw.(map[string]any); ok {
			lines = append(lines, formatSelectionItem(item))
		}
	}
	return strings.Join(lines, "\n")
}

// readRuntimeBytes runs before the 2 s budget starts, so it must not block:
// opening a FIFO for reading waits for a writer, hence the regular-file check first.
func readRuntimeBytes(path string) ([]byte, bool) {
	info, e := os.Stat(path)
	if e != nil || !info.Mode().IsRegular() {
		return nil, false
	}
	f, e := os.Open(path)
	if e != nil {
		return nil, false
	}
	defer f.Close()
	data, e := io.ReadAll(io.LimitReader(f, maxRuntimeFile+1))
	if e != nil || len(data) > maxRuntimeFile {
		return nil, false
	}
	return data, true
}

func readLine(conn net.Conn) ([]byte, *Error) {
	line, e := bufio.NewReader(io.LimitReader(conn, maxResponseLine+1)).ReadBytes('\n')
	if len(line) > maxResponseLine {
		return nil, internal(errors.New("Doan sent a response longer than 64 KiB"))
	}
	if e == nil {
		return line, nil
	}
	var ne net.Error
	if len(line) == 0 || (errors.As(e, &ne) && ne.Timeout()) {
		return nil, appError("app_not_running", "Doan did not answer")
	}
	return nil, internal(errors.New("Doan closed the connection in the middle of a response"))
}

func Active(ctx Context, f Flags, args []string) (Outcome, *Error) {
	if len(args) != 0 {
		return Outcome{}, usageError("active takes no positional arguments")
	}
	r, failure := repository(ctx, f)
	if failure != nil {
		return Outcome{}, failure
	}
	data, ok := readRuntimeBytes(ctx.RuntimePath)
	if !ok {
		return Outcome{}, appError("app_not_running", "Cannot read the Doan runtime file: "+ctx.RuntimePath)
	}
	rt, code := readRuntime(data)
	if code == "app_protocol_mismatch" {
		return Outcome{}, appError(code, "The Doan runtime file has another protocol version: "+ctx.RuntimePath)
	} else if code != "" {
		return Outcome{}, appError(code, "The Doan runtime file is not valid: "+ctx.RuntimePath)
	}
	deadline := ctx.Now().Add(activeTimeout)
	// v15 adds doc; an earlier app refuses it with its v1 bad_request, then v14 the same way, all within one budget.
	version := 15
	line, failure := activeRequestLine(ctx, rt, r.Root, version, deadline)
	if failure != nil {
		return Outcome{}, failure
	}
	if earlierAppRefusal(line) {
		version = 14
		line, failure = activeRequestLine(ctx, rt, r.Root, version, deadline)
		if failure != nil {
			return Outcome{}, failure
		}
	}
	if earlierAppRefusal(line) {
		line, failure = activeRequestLine(ctx, rt, r.Root, 1, deadline)
		if failure != nil {
			return Outcome{}, failure
		}
		selection, failure := readResponse(line, r.Root)
		if failure != nil {
			return Outcome{}, failure
		}
		result := map[string]any{"repo": r.Root}
		if selection != nil {
			result["selection"] = selection
		}
		return Outcome{Result: result, Text: activeText(nil, selection, 0, nil)}, nil
	}
	reply, failure := readResponseActive(line, r.Root, version)
	if failure != nil {
		return Outcome{}, failure
	}
	result := map[string]any{"repo": r.Root}
	var last map[string]any
	if len(reply.selections) > 0 {
		result["selections"] = reply.selections
		if m, ok := reply.selections[len(reply.selections)-1].(map[string]any); ok {
			last = m
			result["selection"] = m
		}
		if reply.omitted > 0 {
			result["omitted"] = reply.omitted
		}
	}
	if reply.hasDoc {
		result["doc"] = reply.doc
	}
	return Outcome{Result: result, Text: activeText(reply.selections, last, reply.omitted, reply.doc)}, nil
}
