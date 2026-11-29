package cli

import (
	"encoding/json"
	"fmt"
	"net"
	"os"
	"path/filepath"
	"reflect"
	"regexp"
	"strings"
	"testing"

	"github.com/SinhyeokKang/doan-design/cli/internal/repo"
)

// The path rule is the listing's (repo.canvasWalk): a canvas `doan ls` lists is one work, open and the socket
// take, at any depth, and a file it leaves out is refused.
func TestCanvasPathRuleMatchesListing(t *testing.T) {
	root := realPath(t, initialized(t))
	files := []string{
		".doan/canvases/a.html", ".doan/ds/b.html",
		".doan/canvases/web/a.html", ".doan/ds/inputs/bo-button.html", ".doan/ds/web/forms/inputs/select.html",
		".doan/canvases/a/b/c/d/e.html", ".doan/canvases/inputs.html", ".doan/canvases/inputs/inputs.html",
		".doan/canvases/my folder/한글 canvas.html",
		".doan/canvases/.draft.html", ".doan/canvases/.drafts/a.html", ".doan/canvases/x/.cache/y/a.html", ".doan/ds/inputs/.a.html",
		".doan/ds/inputs/a.HTML", ".doan/ds/inputs/a.Html", ".doan/canvases/inputs/a.htm", ".doan/canvases/inputs/a.html.tmp",
		".doan/assets/a.html",
	}
	for _, f := range files {
		putFile(t, root, f, validCanvas)
	}
	listed, err := repo.Canvases(root)
	if err != nil {
		t.Fatal(err)
	}
	inList := map[string]bool{}
	for _, p := range listed {
		inList[p] = true
	}
	if !inList[".doan/ds/web/forms/inputs/select.html"] || inList[".doan/ds/inputs/.a.html"] {
		t.Fatalf("listing changed: %v", listed)
	}
	for _, f := range files {
		if got := workCanvasPath.MatchString(f); got != inList[f] {
			t.Errorf("work rule %q: %v, listed %v", f, got, inList[f])
		}
		want := inList[f] && strings.HasPrefix(f, ".doan/canvases/")
		if got := handoffCanvasPath.MatchString(f); got != want {
			t.Errorf("handoff rule %q: %v, want %v", f, got, want)
		}
	}
}

func TestWorkTargetSubfolders(t *testing.T) {
	root := realPath(t, initialized(t))
	putFile(t, root, ".doan/ds/inputs/bo-button.html", validCanvas)
	putFile(t, root, "src/a.html", "src")
	// Existing, a new canvas in an existing folder, and a new canvas in folders not created yet.
	for _, path := range []string{".doan/ds/inputs/bo-button.html", ".doan/ds/inputs/select.html", ".doan/canvases/web/checkout/cart.html", ".doan/ds/web/forms/inputs/select.html"} {
		for _, input := range []string{path, filepath.Join(root, path)} {
			if got, err := workTarget(root, input); err != nil || got != path {
				t.Errorf("%q: %q %v", input, got, err)
			}
		}
	}
	for _, path := range []string{".doan/ds/.drafts/a.html", ".doan/ds/inputs/.a.html", ".doan/ds/inputs/a.HTML", ".doan/canvases/inputs/a.htm", ".doan/assets/inputs/a.html"} {
		got, err := workTarget(root, path)
		if err == nil {
			t.Errorf("accepted %q as %q", path, got)
			continue
		}
		if !strings.Contains(err.Error(), "or a subfolder of either") || !strings.Contains(err.Error(), path) {
			t.Errorf("%q: message %q", path, err)
		}
	}
	// A folder that is a link resolves first: leaving the repo, or landing outside the canvas directories, is refused.
	if err := os.Symlink(t.TempDir(), filepath.Join(root, ".doan/ds/outside")); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(filepath.Join(root, "src"), filepath.Join(root, ".doan/ds/src")); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(filepath.Join(root, ".doan/ds/inputs"), filepath.Join(root, ".doan/canvases/inputs")); err != nil {
		t.Fatal(err)
	}
	for _, path := range []string{".doan/ds/outside/a.html", ".doan/ds/src/a.html", ".doan/ds/src/new.html"} {
		if got, err := workTarget(root, path); err == nil {
			t.Errorf("accepted linked %q as %q", path, got)
		}
	}
	// A link inside the canvas directories is sent as the on-disk path.
	if got, err := workTarget(root, ".doan/canvases/inputs/bo-button.html"); err != nil || got != ".doan/ds/inputs/bo-button.html" {
		t.Errorf("linked folder: %q %v", got, err)
	}
}

// oldCanvasPath is the path pattern of the v3, v4 and v6 schemas before canvases in subfolders.
var oldCanvasPath = regexp.MustCompile(`^\.doan/(canvases|ds)/[^/]+\.html$`)

// oldAppAnswer answers like an app from before subfolders: its schema refuses a subfolder path as bad_request; done has no path.
func oldAppAnswer(version int, ok string) func(map[string]any) string {
	return func(request map[string]any) string {
		if path, ok := request["path"].(string); ok && !oldCanvasPath.MatchString(path) {
			return fmt.Sprintf(`{"v":%d,"ok":false,"error":{"code":"bad_request","message":"The request is not an app-socket v%d request."}}`, version, version)
		}
		return ok
	}
}

func subfolderProject(t *testing.T) string {
	t.Helper()
	root := realPath(t, initialized(t))
	putFile(t, root, ".doan/ds/inputs/bo-button.html", validCanvas)
	putFile(t, root, ".doan/canvases/web/checkout/cart.html", validCanvas)
	putFile(t, root, ".doan/ds/web/forms/inputs/select.html", `<head><meta name="doan:canvas" content="select"></head><body><div data-doan-frame="card" data-doan-prototype="320x200"></div></body>`)
	return root
}

func TestWorkSubfolderCanvas(t *testing.T) {
	root := subfolderProject(t)
	const path = ".doan/ds/inputs/bo-button.html"
	for _, tt := range []struct {
		action string
		flags  Flags
		want   map[string]any
	}{
		{"start", Flags{}, map[string]any{"action": "start", "path": path}},
		{"update", Flags{Frames: []string{"card"}, Note: "Tightening spacing"}, map[string]any{"action": "update", "path": path, "frame": "card", "note": "Tightening spacing"}},
		{"done", Flags{}, map[string]any{"action": "done"}},
	} {
		t.Run(tt.action, func(t *testing.T) {
			app := &fakeApp{requests: make(chan map[string]any, 1), respond: reply(`{"v":3,"ok":true}`)}
			ctx := activeContext(t, root, app.dial(t))
			ctx.WorkProvider, ctx.WorkSession = "claude", "s1"
			tt.flags.Repo = root
			out, e := Work(ctx, tt.flags, []string{tt.action, path})
			assertWork(t, out, e, true)
			want := map[string]any{"v": float64(3), "token": testToken, "root": root, "session": "s1", "provider": "claude"}
			for k, v := range tt.want {
				want[k] = v
			}
			if req := <-app.requests; !reflect.DeepEqual(req, want) {
				t.Fatal(req)
			}
			if tt.action == "done" && !reflect.DeepEqual(out.Result.(map[string]any)["links"], []string{canvasLink(root, path)}) {
				t.Fatal(out.Result)
			}
		})
		// No app: the same answer as for a canvas at the top.
		t.Run(tt.action+" without app", func(t *testing.T) {
			ctx := activeContext(t, root, nil)
			ctx.RuntimePath = filepath.Join(t.TempDir(), "missing")
			tt.flags.Repo = root
			out, e := Work(ctx, tt.flags, []string{tt.action, path})
			assertWork(t, out, e, false)
		})
		// An app from before subfolders refuses the path; work stays best effort.
		t.Run(tt.action+" old app", func(t *testing.T) {
			answer := oldAppAnswer(3, `{"v":3,"ok":true}`)
			app := &fakeApp{requests: make(chan map[string]any, 1), respond: func(c net.Conn, line []byte) {
				var req map[string]any
				json.Unmarshal(line, &req)
				reply(answer(req))(c, line)
			}}
			ctx := activeContext(t, root, app.dial(t))
			tt.flags.Repo = root
			out, e := Work(ctx, tt.flags, []string{tt.action, path})
			// done carries no path, so an old app takes it.
			assertWork(t, out, e, tt.action == "done")
		})
	}
}

func TestOpenSubfolderCanvas(t *testing.T) {
	root := subfolderProject(t)
	for _, tt := range []struct {
		name, path string
		frames     []string
		frame      string
	}{
		{"canvas only", ".doan/ds/inputs/bo-button.html", nil, "none"},
		{"frame", ".doan/canvases/web/checkout/cart.html", []string{"main"}, "found"},
	} {
		h := newLaunchHarness(t)
		app := openedApp(t, h.dir, tt.frame)
		o, failure := h.open(root, []string{tt.path}, tt.frames...)
		if failure != nil {
			t.Fatalf("%s: %v", tt.name, failure)
		}
		if !reflect.DeepEqual(o.Result, map[string]any{"opened": true, "frame": tt.frame}) {
			t.Errorf("%s: %v", tt.name, o.Result)
		}
		if got := app.received(); len(got) != 1 || got[0]["path"] != tt.path {
			t.Errorf("%s: wire %v", tt.name, got)
		}
	}
	// No app and an explicit runtime: the same app_not_running as for a canvas at the top.
	h := newLaunchHarness(t)
	h.ctx.RuntimeExplicit = true
	if _, failure := h.open(root, []string{".doan/ds/inputs/bo-button.html"}); failure == nil || failure.Code != "app_not_running" || len(h.launches) != 0 {
		t.Fatal(failure, h.launches)
	}
	// Refused before the app is asked.
	h = newLaunchHarness(t)
	app := openedApp(t, h.dir, "none")
	for _, path := range []string{".doan/ds/.drafts/a.html", ".doan/ds/inputs/a.HTML"} {
		if _, failure := h.open(root, []string{path}); failure == nil || failure.Code != "usage_error" {
			t.Errorf("%s: %v", path, failure)
		}
	}
	if len(app.received()) != 0 {
		t.Fatal(app.received())
	}
}

func TestOpenPrototypeSubfolderCanvas(t *testing.T) {
	root := subfolderProject(t)
	h := newLaunchHarness(t)
	app := playedApp(t, h.dir)
	o, failure := h.openPrototype(root, []string{".doan/ds/web/forms/inputs/select.html"}, "card")
	if failure != nil || !reflect.DeepEqual(o.Result, map[string]any{"opened": true, "frame": "found", "prototype": true}) {
		t.Fatal(o, failure)
	}
	want := map[string]any{"v": float64(6), "token": testToken, "root": root, "path": ".doan/ds/web/forms/inputs/select.html", "frame": "card", "mark": "320x200"}
	if got := app.received(); len(got) != 1 || !reflect.DeepEqual(got[0], want) {
		t.Fatalf("wire %v", got)
	}
}

// versionSteps fails unless failure is the malformed-request error with guidance to match the app and CLI versions.
func versionSteps(t *testing.T, name string, failure *Error) {
	t.Helper()
	if failure == nil || failure.Code != "internal_error" || !strings.Contains(failure.Message, "malformed") {
		t.Errorf("%s: %v", name, failure)
		return
	}
	// The CLI cannot tell the app's version, so the guidance names the check and the condition, not a cause.
	steps := strings.Join(failure.NextSteps, "\n")
	if !strings.Contains(steps, "matching versions") || !strings.Contains(steps, "before subfolder support") || strings.Contains(steps, "older than this doan CLI") {
		t.Errorf("%s: steps %q", name, failure.NextSteps)
	}
}

// An app from before subfolders refuses a subfolder path as bad_request; the CLI says to match the versions,
// and a canvas at the top still opens there.
func TestOldAppRefusesSubfolderCanvas(t *testing.T) {
	root := subfolderProject(t)
	putFile(t, root, ".doan/canvases/home.html", validCanvas)
	putFile(t, root, ".doan/canvases/proto.html", `<head><meta name="doan:canvas" content="proto"></head><body><div data-doan-frame="card" data-doan-prototype="320x200"></div></body>`)

	h := newLaunchHarness(t)
	startOnboardingApp(t, h.dir, oldAppAnswer(4, `{"v":4,"ok":true,"opened":true,"frame":"none"}`))
	_, failure := h.open(root, []string{".doan/ds/inputs/bo-button.html"})
	versionSteps(t, "open", failure)
	if _, failure := h.open(root, []string{".doan/canvases/home.html"}); failure != nil {
		t.Errorf("open at the top: %v", failure)
	}

	h = newLaunchHarness(t)
	startOnboardingApp(t, h.dir, oldAppAnswer(6, `{"v":6,"ok":true,"played":true}`))
	_, failure = h.openPrototype(root, []string{".doan/ds/web/forms/inputs/select.html"}, "card")
	versionSteps(t, "open --prototype", failure)
	if _, failure := h.openPrototype(root, []string{".doan/canvases/proto.html"}, "card"); failure != nil {
		t.Errorf("open --prototype at the top: %v", failure)
	}

	// A bad_request for a canvas at the top keeps its plain report.
	h = newLaunchHarness(t)
	startOnboardingApp(t, h.dir, func(map[string]any) string { return `{"v":4,"ok":false,"error":{"code":"bad_request","message":"m"}}` })
	if _, failure := h.open(root, []string{".doan/canvases/home.html"}); failure == nil || len(failure.NextSteps) != 0 {
		t.Errorf("top canvas bad_request: %v", failure)
	}

	t.Setenv("DOAN_HANDOFF", testHandoffKey)
	for _, tt := range []struct {
		command string
		version int
	}{{"handoff", 5}, {"send", 8}} {
		dir := shortTempDir(t)
		app := startOnboardingApp(t, dir, oldAppAnswer(tt.version, fmt.Sprintf(`{"v":%d,"ok":true,"requested":true}`, tt.version)))
		t.Setenv("DOAN_RUNTIME", app.runtime)
		v, _ := runMessage(t, tt.command, root, ".doan/canvases/web/checkout/cart.html")
		e, _ := v["error"].(map[string]any)
		failure := &Error{}
		if e != nil {
			failure.Code, _ = e["code"].(string)
			failure.Message, _ = e["message"].(string)
			for _, s := range e["nextSteps"].([]any) {
				failure.NextSteps = append(failure.NextSteps, s.(string))
			}
		} else {
			failure = nil
		}
		versionSteps(t, tt.command, failure)
		if v, exit := runMessage(t, tt.command, root, ".doan/canvases/home.html"); exit != 0 {
			t.Errorf("%s at the top: %v", tt.command, v)
		}
	}
}

func runMessage(t *testing.T, command, root, path string) (map[string]any, int) {
	t.Helper()
	if command == "handoff" {
		return runHandoff(t, root, "", path, "--message", "x")
	}
	return runSend(t, root, "", path, "--message", "x")
}

func TestMessageSubfolderCanvas(t *testing.T) {
	root := subfolderProject(t)
	putFile(t, root, ".doan/canvases/web/flows/checkout/step 1.html", validCanvas)
	t.Setenv("DOAN_HANDOFF", testHandoffKey)
	for _, tt := range []struct {
		command string
		version int
	}{{"handoff", 5}, {"send", 8}} {
		app := startAppAnswering(t, tt.version)
		for _, path := range []string{".doan/canvases/web/checkout/cart.html", ".doan/canvases/web/flows/checkout/step 1.html"} {
			v, exit := runMessage(t, tt.command, root, path)
			if exit != 0 || !reflect.DeepEqual(v["result"], map[string]any{"requested": true, "canvas": path}) {
				t.Errorf("%s %s: %d %v", tt.command, path, exit, v)
				continue
			}
			if _, req := app.request(t); req["path"] != path {
				t.Errorf("%s %s: wire %v", tt.command, path, req)
			}
		}
		// .doan/ds/ stays out at any depth, and a dot folder is refused, before the app is asked.
		for path, says := range map[string]string{".doan/ds/inputs/bo-button.html": "or a subfolder of it", ".doan/canvases/.drafts/a.html": "subfolder"} {
			v, exit := runMessage(t, tt.command, root, path)
			e, _ := v["error"].(map[string]any)
			if exit != 2 || e["code"] != "usage_error" || !strings.Contains(e["message"].(string), says) {
				t.Errorf("%s %s: %d %v", tt.command, path, exit, v)
			}
		}
		app.silent(t)
	}
}

// Join and Clean would turn an empty, `.` or `..` segment typed below a canvas directory into a path the socket and
// links refuse in that spelling; the CLI refuses it as typed. Segments above the canvas directory stay normalised.
func TestWorkTargetRefusesSegmentsTypedBelowTheCanvasDirectory(t *testing.T) {
	root := subfolderProject(t)
	for _, path := range []string{
		".doan/ds/inputs//bo-button.html", ".doan/ds/inputs/./bo-button.html", ".doan/ds/inputs/../inputs/bo-button.html",
		".doan/ds/inputs/x/../bo-button.html", ".doan/canvases//web/checkout/cart.html", ".doan/ds/./inputs/bo-button.html",
		".doan/canvases/../ds/inputs/bo-button.html", "./.doan/ds/inputs//bo-button.html",
	} {
		for _, input := range []string{path, filepath.Join(root, ".") + "/" + path} {
			got, err := workTarget(root, input)
			if err == nil {
				t.Errorf("accepted %q as %q", input, got)
				continue
			}
			if !strings.Contains(err.Error(), "or a subfolder of either") {
				t.Errorf("%q: message %q", input, err)
			}
		}
	}
	for _, input := range []string{"./.doan/ds/inputs/bo-button.html", "src/../.doan/ds/inputs/bo-button.html", filepath.Join(root, ".doan/ds/inputs/bo-button.html")} {
		if got, err := workTarget(root, input); err != nil || got != ".doan/ds/inputs/bo-button.html" {
			t.Errorf("%q: %q %v", input, got, err)
		}
	}
}

// The same refusal at each command's entry: nothing reaches the app.
func TestCommandsRefuseSegmentsTypedBelowTheCanvasDirectory(t *testing.T) {
	root := subfolderProject(t)
	const typed = ".doan/ds/inputs//bo-button.html"
	app := &fakeApp{requests: make(chan map[string]any, 1), respond: reply(`{"v":3,"ok":true}`)}
	ctx := activeContext(t, root, app.dial(t))
	for _, action := range []string{"start", "update"} {
		if _, e := Work(ctx, Flags{Repo: root}, []string{action, typed}); e == nil || e.Code != "usage_error" {
			t.Errorf("work %s: %v", action, e)
		}
	}
	h := newLaunchHarness(t)
	opened := openedApp(t, h.dir, "none")
	if _, failure := h.open(root, []string{typed}); failure == nil || failure.Code != "usage_error" {
		t.Errorf("open: %v", failure)
	}
	if _, failure := h.openPrototype(root, []string{".doan/ds/web/forms/inputs/./select.html"}, "card"); failure == nil || failure.Code != "usage_error" {
		t.Errorf("open --prototype: %v", failure)
	}
	if len(opened.received()) != 0 || len(app.requests) != 0 {
		t.Fatal("asked the app")
	}
	t.Setenv("DOAN_HANDOFF", testHandoffKey)
	for _, command := range []string{"handoff", "send"} {
		messages := startAppAnswering(t, 5)
		v, exit := runMessage(t, command, root, ".doan/canvases/web//checkout/cart.html")
		if e, _ := v["error"].(map[string]any); exit != 2 || e["code"] != "usage_error" {
			t.Errorf("%s: %d %v", command, exit, v)
		}
		messages.silent(t)
	}
}

// handoff and send take only .doan/canvases/, so a path refused by its spelling names that directory alone; a link that
// leaves the repository keeps its own cause.
func TestMessagePathRefusalNamesOnlyCanvases(t *testing.T) {
	root := subfolderProject(t)
	outside := filepath.Join(t.TempDir(), "a.html")
	putFile(t, filepath.Dir(outside), "a.html", validCanvas)
	if err := os.Symlink(outside, filepath.Join(root, ".doan/canvases/web/out.html")); err != nil {
		t.Fatal(err)
	}
	t.Setenv("DOAN_HANDOFF", testHandoffKey)
	for _, command := range []string{"handoff", "send"} {
		for _, path := range []string{".doan/canvases/web/main.HTML", ".doan/canvases/.drafts/a.html", ".doan/canvases/web//main.html", ".doan/ds/inputs/bo-button.html", "src/a.html"} {
			v, exit := runMessage(t, command, root, path)
			e, _ := v["error"].(map[string]any)
			message, _ := e["message"].(string)
			said := strings.TrimSuffix(message, path)
			if exit != 2 || e["code"] != "usage_error" || !strings.Contains(said, ".doan/canvases/") || strings.Contains(said, ".doan/ds/") {
				t.Errorf("%s %s: %d %q", command, path, exit, message)
			}
		}
		v, _ := runMessage(t, command, root, ".doan/canvases/web/out.html")
		if e, _ := v["error"].(map[string]any); e == nil || !strings.Contains(e["message"].(string), "cannot be resolved inside the repository") {
			t.Errorf("%s link: %v", command, v)
		}
	}
}
