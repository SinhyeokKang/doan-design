package cli

import (
	"bytes"
	"encoding/base64"
	"encoding/binary"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"
	"time"

	"github.com/SinhyeokKang/doan-design/cli/internal/canvas"
	"github.com/SinhyeokKang/doan-design/cli/internal/formats"
)

// fakeWebP is a RIFF container whose size field matches its length, as every WebP file's does.
func fakeWebP(size int) []byte {
	data := make([]byte, size)
	copy(data, "RIFF")
	binary.LittleEndian.PutUint32(data[4:8], uint32(size-8))
	copy(data[8:], "WEBPVP8L")
	for i := 16; i < size; i++ {
		data[i] = byte(i * 7)
	}
	return data
}

func TestWebPTarget(t *testing.T) {
	const head = `<head><meta name="doan:canvas" content="a"><meta name="doan:width" content="800"></head>`
	parse := func(body string) canvas.Canvas {
		c, err := canvas.Parse(".doan/canvases/a.html", []byte(head+"<body>"+body+"</body>"))
		if err != nil {
			t.Fatal(err)
		}
		return c
	}
	astral := strings.Repeat("😀", 101)
	for _, tt := range []struct {
		name, body, kind, id string
		code, inMessage      string
	}{
		{name: "frame once", body: `<div data-doan-frame="hero"></div>`, kind: "frame", id: "hero"},
		{name: "unmarked frame renders", body: `<div data-doan-frame="hero"><b data-doan-id="x"></b></div>`, kind: "frame", id: "hero"},
		{name: "element once", body: `<div data-doan-frame="f"><button data-doan-id="login">Log in</button></div>`, kind: "element", id: "login"},
		{name: "element is a frame too", body: `<div data-doan-frame="f" data-doan-id="card"></div>`, kind: "element", id: "card"},
		{name: "no such frame", body: `<div data-doan-frame="other"></div>`, kind: "frame", id: "hero", code: "frame_not_found", inMessage: "No frame hero in .doan/canvases/a.html"},
		{name: "frame twice", body: `<div data-doan-frame="hero"></div><div data-doan-frame="hero"></div>`, kind: "frame", id: "hero", code: "frame_not_found", inMessage: "More than one frame"},
		{name: "frame id only as a data-doan-id", body: `<div data-doan-frame="f"><b data-doan-id="hero"></b></div>`, kind: "frame", id: "hero", code: "frame_not_found"},
		{name: "frame a script adds", body: `<script>document.body.innerHTML='<div data-doan-frame="hero"></div>'</script>`, kind: "frame", id: "hero", code: "frame_not_found"},
		{name: "no such element", body: `<div data-doan-frame="f"><b data-doan-id="x"></b></div>`, kind: "element", id: "login", code: "element_not_found", inMessage: "No element with data-doan-id login in .doan/canvases/a.html"},
		{name: "element twice", body: `<b data-doan-id="login"></b><i data-doan-id="login"></i>`, kind: "element", id: "login", code: "element_not_found", inMessage: "More than one element"},
		{name: "element id only as a frame", body: `<div data-doan-frame="login"></div>`, kind: "element", id: "login", code: "element_not_found"},
		{name: "element only in a template", body: `<template><b data-doan-id="login"></b></template>`, kind: "element", id: "login", code: "element_not_found"},
		{name: "element a script adds", body: `<script>document.body.innerHTML='<b data-doan-id="login"></b>'</script>`, kind: "element", id: "login", code: "element_not_found"},
		// The schema counts code points; the app counts UTF-16 units.
		{name: "frame over 200 UTF-16 units", body: `<div data-doan-frame="` + astral + `"></div>`, kind: "frame", id: astral, code: "frame_not_found", inMessage: "200 UTF-16 units"},
		{name: "element over 200 UTF-16 units", body: `<b data-doan-id="` + astral + `"></b>`, kind: "element", id: astral, code: "element_not_found", inMessage: "200 UTF-16 units"},
	} {
		failure := webpTarget(parse(tt.body), tt.kind, tt.id, ".doan/canvases/a.html")
		if tt.code == "" {
			if failure != nil {
				t.Errorf("%s: %v", tt.name, failure)
			}
			continue
		}
		if failure == nil || failure.Code != tt.code || !strings.Contains(failure.Message, tt.inMessage) || len(failure.NextSteps) == 0 {
			t.Errorf("%s: %+v", tt.name, failure)
		}
	}
	// An element with no data-doan-id gets one only when the person agrees (agent rule: change only what was asked).
	failure := webpTarget(parse(`<b></b>`), "element", "login", ".doan/canvases/a.html")
	steps := strings.Join(failure.NextSteps, "\n")
	for _, want := range []string{"written once in the canvas file", "not one a script adds", "has no `data-doan-id`, ask the user before adding one"} {
		if !strings.Contains(steps, want) {
			t.Errorf("element_not_found steps miss %q: %q", want, steps)
		}
	}
}

func TestRenderStartRequest(t *testing.T) {
	for _, target := range []renderTarget{
		{root: "/Users/me/repo", path: ".doan/canvases/web/pay.html", kind: "frame", id: "pay"},
		{root: "/Users/me/repo", path: ".doan/ds/buttons.html", kind: "element", id: "primary"},
	} {
		got, failure := renderStartRequest(target)
		want := map[string]any{"v": 10, "op": "start", "root": target.root, "path": target.path, target.kind: target.id}
		if failure != nil || !reflect.DeepEqual(got, want) {
			t.Fatal(got, failure)
		}
		probe := map[string]any{"token": ""}
		for k, v := range got {
			probe[k] = v
		}
		if err := formats.ValidateRenderRequest(probe); err != nil {
			t.Fatal(err)
		}
	}
	if _, failure := renderStartRequest(renderTarget{root: "/r", path: ".doan/assets/a.html", kind: "frame", id: "f"}); failure == nil || failure.Code != "usage_error" {
		t.Fatal(failure)
	}
}

func TestRenderReply(t *testing.T) {
	target := renderTarget{root: "/Users/me/repo", path: ".doan/canvases/home.html", kind: "element", id: "login"}
	runtimePath := "/Users/me/Library/Application Support/doan/runtime.json"
	secrets := []string{testToken, runtimePath}
	chunk := base64.StdEncoding.EncodeToString([]byte("RIFFabcd"))
	for _, tt := range []struct {
		name, op, line  string
		offset          int64
		answer          renderAnswer
		code, inMessage string
	}{
		{name: "started", op: "start", line: `{"v":10,"ok":true,"requestId":"r-1"}`, answer: renderAnswer{requestID: "r-1"}},
		{name: "v 10.0 reads as 10", op: "start", line: `{"v":10.0,"ok":true,"requestId":"r-1"}`, answer: renderAnswer{requestID: "r-1"}},
		{name: "pending", op: "status", line: `{"v":10,"ok":true,"state":"pending"}`, answer: renderAnswer{}},
		{name: "done", op: "status", line: `{"v":10,"ok":true,"state":"done","bytes":3591204}`, answer: renderAnswer{done: true, bytes: 3591204}},
		{name: "chunk", op: "read", offset: 46080, line: `{"v":10,"ok":true,"offset":46080,"data":"` + chunk + `"}`, answer: renderAnswer{data: []byte("RIFFabcd")}},
		// The reply must be one its request can get.
		{name: "start answered with a state", op: "start", line: `{"v":10,"ok":true,"state":"pending"}`, code: "internal_error"},
		{name: "status answered with an id", op: "status", line: `{"v":10,"ok":true,"requestId":"r-1"}`, code: "internal_error"},
		{name: "status answered with a chunk", op: "status", line: `{"v":10,"ok":true,"offset":0,"data":"` + chunk + `"}`, code: "internal_error"},
		{name: "read answered with done", op: "read", line: `{"v":10,"ok":true,"state":"done","bytes":8}`, code: "internal_error"},
		{name: "chunk at another offset", op: "read", offset: 0, line: `{"v":10,"ok":true,"offset":46080,"data":"` + chunk + `"}`, code: "internal_error"},
		// Refusals.
		{name: "stale token", op: "start", line: `{"v":10,"ok":false,"error":{"code":"bad_token","message":"m"}}`, code: "app_not_running"},
		{name: "malformed request", op: "start", line: `{"v":10,"ok":false,"error":{"code":"bad_request","message":"m"}}`, code: "internal_error"},
		{name: "unregistered root", op: "start", line: `{"v":10,"ok":false,"error":{"code":"project_not_open","message":"m"}}`, code: "project_not_open", inMessage: `"/Users/me/repo"`},
		{name: "busy keeps the app's reason", op: "start", line: `{"v":10,"ok":false,"error":{"code":"busy","message":"Doan is rendering another image."}}`, code: "busy", inMessage: "Doan is rendering another image."},
		{name: "busy, empty reason", op: "start", line: `{"v":10,"ok":false,"error":{"code":"busy","message":" "}}`, code: "busy", inMessage: "cannot render right now"},
		{name: "canvas not in the list", op: "start", line: `{"v":10,"ok":false,"error":{"code":"canvas_not_found","message":"m"}}`, code: "canvas_not_found", inMessage: ".doan/canvases/home.html"},
		{name: "target not in the loaded canvas", op: "status", line: `{"v":10,"ok":false,"error":{"code":"target_not_found","message":"m"}}`, code: "target_not_found", inMessage: "element login"},
		{name: "empty target", op: "status", line: `{"v":10,"ok":false,"error":{"code":"target_empty","message":"m"}}`, code: "target_empty", inMessage: "element login"},
		{name: "too large keeps the app's size", op: "status", line: `{"v":10,"ok":false,"error":{"code":"target_too_large","message":"The element is 9000 x 400 CSS px."}}`, code: "target_too_large", inMessage: "9000 x 400"},
		{name: "render failed keeps the app's reason", op: "status", line: `{"v":10,"ok":false,"error":{"code":"render_failed","message":"The canvas did not finish loading in time."}}`, code: "render_failed", inMessage: "did not finish loading"},
		{name: "expired", op: "read", line: `{"v":10,"ok":false,"error":{"code":"result_expired","message":"m"}}`, code: "result_expired"},
		{name: "expired at status", op: "status", line: `{"v":10,"ok":false,"error":{"code":"result_expired","message":"m"}}`, code: "result_expired"},
		{name: "stale token at read", op: "read", line: `{"v":10,"ok":false,"error":{"code":"bad_token","message":"m"}}`, code: "app_not_running"},
		{name: "malformed status", op: "status", line: `{"v":10,"ok":false,"error":{"code":"bad_request","message":"m"}}`, code: "internal_error", inMessage: "malformed"},
		{name: "malformed read", op: "read", line: `{"v":10,"ok":false,"error":{"code":"bad_request","message":"m"}}`, code: "internal_error", inMessage: "malformed"},
		// A refusal only another op can get is outside the protocol.
		{name: "busy at read", op: "read", line: `{"v":10,"ok":false,"error":{"code":"busy","message":"m"}}`, code: "internal_error", inMessage: "read request"},
		{name: "busy at status", op: "status", line: `{"v":10,"ok":false,"error":{"code":"busy","message":"m"}}`, code: "internal_error", inMessage: "status request"},
		{name: "unregistered root at status", op: "status", line: `{"v":10,"ok":false,"error":{"code":"project_not_open","message":"m"}}`, code: "internal_error"},
		{name: "canvas not found at read", op: "read", line: `{"v":10,"ok":false,"error":{"code":"canvas_not_found","message":"m"}}`, code: "internal_error"},
		{name: "empty target at start", op: "start", line: `{"v":10,"ok":false,"error":{"code":"target_empty","message":"m"}}`, code: "internal_error"},
		{name: "render failed at read", op: "read", line: `{"v":10,"ok":false,"error":{"code":"render_failed","message":"m"}}`, code: "internal_error"},
		{name: "expired at start", op: "start", line: `{"v":10,"ok":false,"error":{"code":"result_expired","message":"m"}}`, code: "internal_error"},
		// Any integer spelling the schema takes reads exactly; a fraction, an out-of-range value or another offset does not.
		{name: "bytes 40.0", op: "status", line: `{"v":10,"ok":true,"state":"done","bytes":40.0}`, answer: renderAnswer{done: true, bytes: 40}},
		{name: "bytes 4e1", op: "status", line: `{"v":10,"ok":true,"state":"done","bytes":4e1}`, answer: renderAnswer{done: true, bytes: 40}},
		{name: "bytes 400E-1", op: "status", line: `{"v":10,"ok":true,"state":"done","bytes":400E-1}`, answer: renderAnswer{done: true, bytes: 40}},
		{name: "bytes at int64's top", op: "status", line: `{"v":10,"ok":true,"state":"done","bytes":9223372036854775807}`, answer: renderAnswer{done: true, bytes: 9223372036854775807}},
		{name: "bytes past int64", op: "status", line: `{"v":10,"ok":true,"state":"done","bytes":9223372036854775808}`, code: "internal_error"},
		{name: "bytes 1e19", op: "status", line: `{"v":10,"ok":true,"state":"done","bytes":1e19}`, code: "internal_error"},
		{name: "bytes 2^53 plus one", op: "status", line: `{"v":10,"ok":true,"state":"done","bytes":9007199254740993.0}`, answer: renderAnswer{done: true, bytes: 9007199254740993}},
		{name: "bytes 40.5", op: "status", line: `{"v":10,"ok":true,"state":"done","bytes":40.5}`, code: "internal_error"},
		{name: "offset 0e0", op: "read", offset: 0, line: `{"v":10,"ok":true,"offset":0e0,"data":"` + chunk + `"}`, answer: renderAnswer{data: []byte("RIFFabcd")}},
		{name: "offset 4.608e4", op: "read", offset: 46080, line: `{"v":10,"ok":true,"offset":4.608e4,"data":"` + chunk + `"}`, answer: renderAnswer{data: []byte("RIFFabcd")}},
		{name: "offset 4.608e4 for 0", op: "read", offset: 0, line: `{"v":10,"ok":true,"offset":4.608e4,"data":"` + chunk + `"}`, code: "internal_error"},
		// Another protocol.
		{name: "older app, v1 bad_request", op: "start", line: `{"v":1,"ok":false,"error":{"code":"bad_request","message":"The request is not an app-socket v1 request."}}`, code: "app_protocol_mismatch"},
		{name: "a v9 answer", op: "start", line: `{"v":9,"ok":true,"order":"name","own":true}`, code: "app_protocol_mismatch"},
		{name: "v 10.5", op: "status", line: `{"v":10.5,"ok":true,"state":"pending"}`, code: "app_protocol_mismatch"},
		{name: "not json", op: "start", line: `nope`, code: "internal_error"},
		{name: "two values", op: "start", line: `{"v":10,"ok":true,"requestId":"r"} {}`, code: "internal_error"},
		{name: "schema: CLI code from the app", op: "start", line: `{"v":10,"ok":false,"error":{"code":"element_not_found","message":"m"}}`, code: "internal_error"},
		{name: "token as a field", op: "start", line: `{"v":10,"ok":true,"requestId":"` + testToken[:64] + `"}`, code: "internal_error"},
	} {
		answer, failure := renderReply([]byte(tt.line), tt.op, tt.offset, target, secrets)
		if tt.code == "" {
			if failure != nil || !reflect.DeepEqual(answer, tt.answer) {
				t.Errorf("%s: %+v %v", tt.name, answer, failure)
			}
			continue
		}
		if failure == nil || failure.Code != tt.code {
			t.Errorf("%s: %+v %v", tt.name, answer, failure)
			continue
		}
		if !strings.Contains(failure.Message, tt.inMessage) {
			t.Errorf("%s: message %q", tt.name, failure.Message)
		}
		if failure.Code != "internal_error" && len(failure.NextSteps) == 0 {
			t.Errorf("%s: no next steps", tt.name)
		}
	}
	// A message that names the token or the runtime file is replaced.
	for _, leak := range secrets {
		_, failure := renderReply([]byte(`{"v":10,"ok":false,"error":{"code":"render_failed","message":"see `+leak+`"}}`), "status", 0, target, secrets)
		if failure == nil || strings.Contains(failure.Message, leak) {
			t.Errorf("leaked %q: %v", leak, failure)
		}
	}
}

// exportUnreachable is the whole app_not_running recovery for export: never launched, and no Codex rule to lean on
// (Doan's Codex rule does not allow `doan export`).
var exportUnreachable = []string{
	"Ask the user to open Doan, then run `doan export` again",
	"If Doan is open, a sandbox may block this shell from its socket: get approval to run `doan export` outside the sandbox in the current permission mode, or ask the user to run the same command in their terminal",
	"If it still fails with Doan open, ask the user to open Doan from Applications and check Settings… > About",
}

func TestRenderFailureSteps(t *testing.T) {
	steps := func(code string) string { return strings.Join(renderFailure(code, "m").NextSteps, "\n") }
	if got := renderFailure("app_not_running", "m").NextSteps; !reflect.DeepEqual(got, exportUnreachable) {
		t.Errorf("app_not_running: %q", got)
	}
	// A failed render asks before any edit and looks only at the requested canvas.
	if got := renderFailure("render_failed", "m").NextSteps; !reflect.DeepEqual(got, []string{"Run `doan check` on the requested canvas. Report any errors and ask before editing. Retry the export once. If it still fails, report Doan's message"}) {
		t.Errorf("render_failed: %q", got)
	}
	if s := steps("target_too_large"); !strings.Contains(s, "8,191 CSS px") {
		t.Errorf("target_too_large: %q", s)
	}
	for _, code := range []string{"app_not_running", "app_protocol_mismatch", "project_not_open", "busy", "canvas_not_found", "target_not_found", "target_empty", "target_too_large", "render_failed", "result_expired"} {
		if steps(code) == "" {
			t.Errorf("%s has no next steps", code)
		}
		if strings.Contains(steps(code), "doan open") {
			t.Errorf("%s sends the agent to doan open", code)
		}
	}
}

func TestCollectRender(t *testing.T) {
	image := fakeWebP(2*renderChunk + 123)
	serve := func(data []byte) func(int64) (renderAnswer, *Error) {
		return func(offset int64) (renderAnswer, *Error) {
			end := min(offset+renderChunk, int64(len(data)))
			return renderAnswer{data: data[offset:end]}, nil
		}
	}
	var offsets []int64
	got, failure := collectRender(int64(len(image)), func(offset int64) (renderAnswer, *Error) {
		offsets = append(offsets, offset)
		return serve(image)(offset)
	})
	if failure != nil || !bytes.Equal(got, image) || !reflect.DeepEqual(offsets, []int64{0, renderChunk, 2 * renderChunk}) {
		t.Fatalf("%v %v %d bytes", failure, offsets, len(got))
	}
	small := fakeWebP(40)
	if got, failure := collectRender(40, serve(small)); failure != nil || !bytes.Equal(got, small) {
		t.Fatal(failure)
	}
	for _, tt := range []struct {
		name  string
		total int64
		read  func(int64) (renderAnswer, *Error)
	}{
		{name: "a short middle chunk", total: int64(len(image)), read: func(offset int64) (renderAnswer, *Error) {
			a, _ := serve(image)(offset)
			if offset == 0 {
				a.data = a.data[:renderChunk-1]
			}
			return a, nil
		}},
		{name: "a chunk past the total", total: 40, read: func(int64) (renderAnswer, *Error) { return renderAnswer{data: fakeWebP(41)}, nil }},
		{name: "a missing last chunk", total: int64(len(image)), read: func(offset int64) (renderAnswer, *Error) {
			if offset == 2*renderChunk {
				return renderAnswer{data: []byte{}}, nil
			}
			return serve(image)(offset)
		}},
		{name: "not RIFF", total: 40, read: serve(append([]byte("JUNK"), fakeWebP(40)[4:]...))},
		{name: "not WEBP", total: 40, read: serve(append(append(fakeWebP(40)[:8:8], "WAVE"...), fakeWebP(40)[12:]...))},
		{name: "RIFF size disagrees", total: 40, read: serve(append(fakeWebP(41)[:8:8], fakeWebP(40)[8:]...))},
		{name: "too short for a header", total: 8, read: serve([]byte("RIFF\x00\x00\x00\x00"))},
	} {
		if got, failure := collectRender(tt.total, tt.read); failure == nil || failure.Code != "internal_error" || got != nil {
			t.Errorf("%s: %v", tt.name, failure)
		}
	}
	// A refusal while reading ends the read with that refusal.
	expired := renderFailure("result_expired", "m")
	if _, failure := collectRender(int64(len(image)), func(int64) (renderAnswer, *Error) { return renderAnswer{}, expired }); failure != expired {
		t.Fatal(failure)
	}
}

func TestAwaitRender(t *testing.T) {
	clock := time.Unix(0, 0)
	now := func() time.Time { return clock }
	sleep := func(d time.Duration) { clock = clock.Add(d) }
	answers := []renderAnswer{{}, {}, {done: true, bytes: 99}}
	asked := 0
	total, failure := awaitRender(now, sleep, func(time.Time) (renderAnswer, *Error) { asked++; return answers[asked-1], nil })
	if failure != nil || total != 99 || asked != 3 {
		t.Fatal(total, failure, asked)
	}
	// A refusal from status ends the wait.
	failed := renderFailure("target_empty", "m")
	if _, failure := awaitRender(now, sleep, func(time.Time) (renderAnswer, *Error) { return renderAnswer{}, failed }); failure != failed {
		t.Fatal(failure)
	}
	// The app's job limit is 30 s; the CLI stops a little after it, never waiting on a silent pending.
	start := clock
	asked = 0
	_, failure = awaitRender(now, sleep, func(time.Time) (renderAnswer, *Error) { asked++; return renderAnswer{}, nil })
	if failure == nil || failure.Code != "render_failed" || clock.Sub(start) < 30*time.Second || clock.Sub(start) > renderWait || asked < 2 {
		t.Fatal(failure, clock.Sub(start), asked)
	}
}

// renderWait is a deadline: every sleep and every exchange ends by it, even when each exchange takes most of its 2 s.
func TestAwaitRenderDeadline(t *testing.T) {
	clock := time.Unix(0, 0)
	start := clock
	now := func() time.Time { return clock }
	sleep := func(d time.Duration) {
		if clock.Add(d).After(start.Add(renderWait)) {
			t.Errorf("sleeps past the deadline: %v", clock.Add(d).Sub(start))
		}
		clock = clock.Add(d)
	}
	var latest time.Time
	// An app that takes 1.95 s per status answer and would say done at 37.15 s.
	_, failure := awaitRender(now, sleep, func(deadline time.Time) (renderAnswer, *Error) {
		if deadline.After(start.Add(renderWait)) || deadline.After(clock.Add(activeTimeout)) {
			t.Errorf("exchange deadline %v past the wait or the exchange limit", deadline.Sub(start))
		}
		if deadline.After(latest) {
			latest = deadline
		}
		answered := clock.Add(1950 * time.Millisecond)
		if answered.After(deadline) {
			clock = deadline
			return renderAnswer{}, appError("app_not_running", "Doan did not answer")
		}
		clock = answered
		if clock.Sub(start) >= 37*time.Second {
			return renderAnswer{done: true, bytes: 8}, nil
		}
		return renderAnswer{}, nil
	})
	if failure == nil || failure.Code != "render_failed" || clock.Sub(start) > renderWait {
		t.Fatal(failure, clock.Sub(start))
	}
	if latest != start.Add(renderWait) {
		t.Errorf("last exchange deadline %v; want the wait's end", latest.Sub(start))
	}
}

// renderApp answers each request through reply, which sees the request and returns the reply line.
func startRenderApp(t *testing.T, reply func(req map[string]any) string) *removeApp {
	t.Helper()
	app := startRemoveApp(t)
	go func() {
		for line := range app.lines {
			var req map[string]any
			json.Unmarshal(line, &req)
			app.replies <- reply(req)
		}
	}()
	return app
}

func webpProject(t *testing.T) (root, out string) {
	t.Helper()
	root = realPath(t, initialized(t))
	putFile(t, root, ".doan/canvases/web/home.html", `<head><meta name="doan:canvas" content="home"><meta name="doan:width" content="800"></head><body><div data-doan-frame="hero"><button data-doan-id="login">Log in</button></div></body>`)
	return root, filepath.Join(realPath(t, t.TempDir()), "login.webp")
}

func runExport(t *testing.T, root string, args ...string) (map[string]any, int) {
	t.Helper()
	var out, errout bytes.Buffer
	code := Run(append(append([]string{"export"}, args...), "--repo", root, "--json"), strings.NewReader(""), &out, &errout)
	if errout.Len() != 0 {
		t.Fatalf("stderr %s", &errout)
	}
	var v map[string]any
	if err := json.Unmarshal(out.Bytes(), &v); err != nil {
		t.Fatal(err, out.String())
	}
	if err := formats.ValidateEnvelope(v); err != nil {
		t.Fatal(err)
	}
	return v, code
}

// renderScript replies as an app that renders image after one pending status.
func renderScript(t *testing.T, image []byte) (func(map[string]any) string, *[]map[string]any) {
	var requests []map[string]any
	statuses := 0
	return func(req map[string]any) string {
		requests = append(requests, req)
		probe := map[string]any{}
		for k, v := range req {
			probe[k] = v
		}
		if err := formats.ValidateRenderRequest(probe); err != nil {
			t.Errorf("request %v: %v", req, err)
		}
		switch req["op"] {
		case "start":
			return `{"v":10,"ok":true,"requestId":"r-1"}`
		case "status":
			statuses++
			if statuses == 1 {
				return `{"v":10,"ok":true,"state":"pending"}`
			}
			return fmt.Sprintf(`{"v":10,"ok":true,"state":"done","bytes":%d}`, len(image))
		default:
			offset := int64(req["offset"].(float64))
			end := min(offset+renderChunk, int64(len(image)))
			return fmt.Sprintf(`{"v":10,"ok":true,"offset":%d,"data":"%s"}`, offset, base64.StdEncoding.EncodeToString(image[offset:end]))
		}
	}, &requests
}

func TestExportWebPOverV10(t *testing.T) {
	root, out := webpProject(t)
	image := fakeWebP(renderChunk + 500)
	script, requests := renderScript(t, image)
	startRenderApp(t, script)
	v, exit := runExport(t, root, ".doan/canvases/web/home.html", "--element", "login", "--webp", "-o", out)
	if exit != 0 {
		t.Fatal(v)
	}
	want := map[string]any{"path": ".doan/canvases/web/home.html", "output": out, "bytes": float64(len(image)), "webp": true, "element": "login"}
	if !reflect.DeepEqual(v["result"], want) {
		t.Fatalf("%v", v["result"])
	}
	if written, err := os.ReadFile(out); err != nil || !bytes.Equal(written, image) {
		t.Fatal(err, len(written))
	}
	var ops []string
	for _, req := range *requests {
		ops = append(ops, req["op"].(string))
		if req["token"] != testToken {
			t.Errorf("token %v", req["token"])
		}
	}
	if !reflect.DeepEqual(ops, []string{"start", "status", "status", "read", "read"}) {
		t.Fatal(ops)
	}
	if start := (*requests)[0]; !reflect.DeepEqual(start, map[string]any{"v": float64(10), "token": testToken, "op": "start", "root": root, "path": ".doan/canvases/web/home.html", "element": "login"}) {
		t.Fatal(start)
	}
	if read := (*requests)[4]; read["requestId"] != "r-1" || read["offset"] != float64(renderChunk) {
		t.Fatal(read)
	}
	// An existing file is kept without --force and replaced with it.
	script, _ = renderScript(t, image)
	startRenderApp(t, script)
	if v, exit := runExport(t, root, ".doan/canvases/web/home.html", "--frame", "hero", "--webp", "-o", out); exit != 2 || v["error"].(map[string]any)["code"] != "destination_exists" {
		t.Fatal(v)
	}
	other := fakeWebP(64)
	script, _ = renderScript(t, other)
	startRenderApp(t, script)
	if v, exit := runExport(t, root, ".doan/canvases/web/home.html", "--frame", "hero", "--webp", "-o", out, "--force"); exit != 0 || v["result"].(map[string]any)["frame"] != "hero" {
		t.Fatal(v)
	}
	if written, _ := os.ReadFile(out); !bytes.Equal(written, other) {
		t.Fatal("not replaced")
	}
}

func TestExportWebPHumanOutput(t *testing.T) {
	root, out := webpProject(t)
	script, _ := renderScript(t, fakeWebP(64))
	startRenderApp(t, script)
	var stdout, errout bytes.Buffer
	if code := Run([]string{"export", ".doan/canvases/web/home.html", "--frame", "hero", "--webp", "-o", out, "--repo", root}, strings.NewReader(""), &stdout, &errout); code != 0 || errout.Len() != 0 {
		t.Fatal(code, errout.String())
	}
	if stdout.String() != "Exported .doan/canvases/web/home.html frame hero to "+out+" as WebP (64 bytes)\n" {
		t.Fatalf("%q", stdout.String())
	}
}

func TestExportWebPRefusesBeforeAskingTheApp(t *testing.T) {
	root, out := webpProject(t)
	putFile(t, root, ".doan/canvases/nowidth.html", `<head><meta name="doan:canvas" content="nowidth"></head><body><div data-doan-frame="hero"></div></body>`)
	app := startRemoveApp(t)
	for _, tt := range []struct {
		args []string
		code string
	}{
		{[]string{".doan/canvases/web/home.html", "--element", "logout", "--webp", "-o", out}, "element_not_found"},
		{[]string{".doan/canvases/web/home.html", "--frame", "footer", "--webp", "-o", out}, "frame_not_found"},
		{[]string{".doan/canvases/missing.html", "--frame", "hero", "--webp", "-o", out}, "canvas_not_found"},
		{[]string{".doan/canvases/nowidth.html", "--frame", "hero", "--webp", "-o", out}, "export_refused"},
		{[]string{".doan/canvases/web/home.html", "--frame", "hero", "--webp", "-o", filepath.Join(root, ".doan", "x.webp")}, "usage_error"},
		{[]string{".doan/canvases/web/home.html", "--webp", "-o", out}, "usage_error"},
	} {
		v, exit := runExport(t, root, tt.args...)
		if v["ok"] != false || v["error"].(map[string]any)["code"] != tt.code || exit != ExitCode(tt.code) {
			t.Errorf("%v: %d %v", tt.args, exit, v)
		}
		app.silent(t)
	}
	if _, err := os.Stat(out); !os.IsNotExist(err) {
		t.Fatal("wrote a file", err)
	}
}

func TestExportWebPAppFailures(t *testing.T) {
	root, out := webpProject(t)
	args := []string{".doan/canvases/web/home.html", "--element", "login", "--webp", "-o", out}
	failWith := func(op, line string) func(map[string]any) string {
		return func(req map[string]any) string {
			switch {
			case req["op"] == op:
				return line
			case req["op"] == "start":
				return `{"v":10,"ok":true,"requestId":"r-1"}`
			case req["op"] == "status":
				return `{"v":10,"ok":true,"state":"done","bytes":64}`
			}
			return `{"v":10,"ok":true,"offset":0,"data":"` + base64.StdEncoding.EncodeToString(fakeWebP(64)) + `"}`
		}
	}
	refusal := func(code string) string {
		return `{"v":10,"ok":false,"error":{"code":"` + code + `","message":"m"}}`
	}
	for _, tt := range []struct {
		op, line, code string
	}{
		{"start", refusal("project_not_open"), "project_not_open"},
		{"start", refusal("busy"), "busy"},
		{"start", refusal("canvas_not_found"), "canvas_not_found"},
		{"start", refusal("bad_token"), "app_not_running"},
		{"start", `{"v":1,"ok":false,"error":{"code":"bad_request","message":"The request is not an app-socket v1 request."}}`, "app_protocol_mismatch"},
		{"status", refusal("target_not_found"), "target_not_found"},
		{"status", refusal("target_empty"), "target_empty"},
		{"status", refusal("target_too_large"), "target_too_large"},
		{"status", refusal("render_failed"), "render_failed"},
		{"read", refusal("result_expired"), "result_expired"},
		{"read", `{"v":10,"ok":true,"offset":0,"data":"` + base64.StdEncoding.EncodeToString(bytes.Repeat([]byte("x"), 64)) + `"}`, "internal_error"},
		// The app quits after reading the request.
		{"status", "", "app_not_running"},
	} {
		startRenderApp(t, failWith(tt.op, tt.line))
		v, exit := runExport(t, root, args...)
		if v["ok"] != false || v["error"].(map[string]any)["code"] != tt.code || exit != ExitCode(tt.code) {
			t.Errorf("%s %s: %d %v", tt.op, tt.code, exit, v)
		}
		if _, err := os.Stat(out); !os.IsNotExist(err) {
			t.Fatalf("%s: wrote a file", tt.code)
		}
	}
}

func TestExportWebPWithoutTheApp(t *testing.T) {
	root, out := webpProject(t)
	t.Setenv("DOAN_RUNTIME", filepath.Join(t.TempDir(), "runtime.json"))
	v, exit := runExport(t, root, ".doan/canvases/web/home.html", "--frame", "hero", "--webp", "-o", out)
	failure := v["error"].(map[string]any)
	if exit != 3 || failure["code"] != "app_not_running" || !strings.Contains(strings.Join(stringsOf(failure["nextSteps"]), "\n"), "Ask the user to open Doan") {
		t.Fatal(exit, v)
	}
}

func TestRenderCodesExitByKind(t *testing.T) {
	for code, exit := range map[string]int{
		"element_not_found": 2, "target_not_found": 2, "target_empty": 2, "target_too_large": 2,
		"render_failed": 5, "result_expired": 5, "busy": 5, "canvas_not_found": 2, "frame_not_found": 2,
		"app_not_running": 3, "app_protocol_mismatch": 3, "project_not_open": 3,
	} {
		if got := ExitCode(code); got != exit {
			t.Errorf("%s exits %d; want %d", code, got, exit)
		}
	}
}

// Every way of not reaching the app ends with the same export recovery: no runtime file, no answer, a closed connection.
func TestExportWebPUnreachableSteps(t *testing.T) {
	root, out := webpProject(t)
	args := []string{".doan/canvases/web/home.html", "--frame", "hero", "--webp", "-o", out}
	check := func(name string) {
		t.Helper()
		v, exit := runExport(t, root, args...)
		failure := v["error"].(map[string]any)
		if exit != 3 || failure["code"] != "app_not_running" || !reflect.DeepEqual(stringsOf(failure["nextSteps"]), exportUnreachable) {
			t.Errorf("%s: %d %v", name, exit, v)
		}
	}
	t.Setenv("DOAN_RUNTIME", filepath.Join(t.TempDir(), "runtime.json"))
	check("no runtime file")
	app := startRemoveApp(t)
	app.replies <- ""
	check("closed after the request")
	app.request(t)
	// No answer within the exchange's 2 s.
	check("read timeout")
	app.request(t)
	app.replies <- ""
}
