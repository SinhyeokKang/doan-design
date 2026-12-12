package cli

import (
	"encoding/json"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"sync"
	"testing"
)

func (h *launchHarness) openDoc(root string, args []string, docs []string, frames ...string) (Outcome, *Error) {
	ctx := h.ctx
	ctx.Start = root
	return Open(ctx, Flags{Repo: root, Frames: frames, Docs: docs, Given: map[string]bool{}}, args)
}

func docProject(t *testing.T) string {
	t.Helper()
	root := realPath(t, initialized(t))
	putFile(t, root, ".doan/canvases/home.spec.md", "# Spec\n")
	putFile(t, root, ".doan/assets/brief.md", "# Brief\n")
	putFile(t, root, ".doan/canvases/lonely.md", "# Lonely\n")
	putFile(t, root, ".doan/canvases/home.html", docCanvas("home", `<meta name="doan:doc" content="home.spec.md" data-doan-title="Spec"><meta name="doan:doc" content="../assets/brief.md"><meta name="doan:doc" content="gone.md">`))
	return root
}

func docOpenedApp(t *testing.T, dir, frame, doc string) *onboardingApp {
	return startOnboardingApp(t, dir, func(map[string]any) string {
		return `{"v":16,"ok":true,"opened":true,"frame":"` + frame + `","doc":"` + doc + `"}`
	})
}

func TestOpenDocSendsTheV16Request(t *testing.T) {
	root := docProject(t)
	for _, tt := range []struct {
		name         string
		doc          string
		frames       []string
		frame, shown string
		wantDoc      string
		text         string
	}{
		{"beside the canvas", ".doan/canvases/home.spec.md", nil, "none", "shown", ".doan/canvases/home.spec.md",
			"Opened .doan/canvases/home.html in Doan, showing the document Spec"},
		{"absolute, with a frame", filepath.Join(root, ".doan/assets/brief.md"), []string{"main"}, "found", "shown", ".doan/assets/brief.md",
			"Opened .doan/canvases/home.html in Doan at frame main, showing the document brief.md"},
		{"missing file the canvas attaches", ".doan/canvases/gone.md", nil, "none", "shown", ".doan/canvases/gone.md",
			"Opened .doan/canvases/home.html in Doan, showing the document gone.md"},
		{"no longer attached in the app", "./.doan/canvases/home.spec.md", nil, "none", "missing", ".doan/canvases/home.spec.md",
			"Opened .doan/canvases/home.html in Doan; the document .doan/canvases/home.spec.md is no longer attached, so the document panel was left as it was"},
	} {
		t.Run(tt.name, func(t *testing.T) {
			h := newLaunchHarness(t)
			app := docOpenedApp(t, h.dir, tt.frame, tt.shown)
			o, failure := h.openDoc(root, []string{".doan/canvases/home.html"}, []string{tt.doc}, tt.frames...)
			if failure != nil {
				t.Fatal(failure)
			}
			if !reflect.DeepEqual(o.Result, map[string]any{"opened": true, "frame": tt.frame, "doc": tt.shown}) || o.Text != tt.text {
				t.Errorf("%v %q", o.Result, o.Text)
			}
			want := map[string]any{"v": float64(16), "token": testToken, "root": root, "path": ".doan/canvases/home.html", "doc": tt.wantDoc}
			if len(tt.frames) > 0 {
				want["frame"] = tt.frames[0]
			}
			if got := app.received(); len(got) != 1 || !reflect.DeepEqual(got[0], want) {
				t.Errorf("wire %v", got)
			}
		})
	}
}

func TestOpenDocRefusesWithoutAskingTheApp(t *testing.T) {
	root := docProject(t)
	for _, tt := range []struct {
		name, code, in string
		docs           []string
		prototype      bool
	}{
		{"not attached", "doc_not_found", "does not attach the document .doan/canvases/lonely.md", []string{".doan/canvases/lonely.md"}, false},
		{"missing and not attached", "doc_not_found", "does not attach", []string{".doan/canvases/nope.md"}, false},
		{"not markdown", "usage_error", ".md", []string{".doan/canvases/home.html"}, false},
		{"upper-case extension", "usage_error", ".md", []string{".doan/canvases/home.spec.MD"}, false},
		{"outside the repo", "usage_error", "inside the repo", []string{"../outside.md"}, false},
		{"twice", "usage_error", "one --doc", []string{".doan/canvases/home.spec.md", ".doan/assets/brief.md"}, false},
		{"with a prototype", "usage_error", "--prototype", []string{".doan/canvases/home.spec.md"}, true},
	} {
		t.Run(tt.name, func(t *testing.T) {
			h := newLaunchHarness(t)
			app := docOpenedApp(t, h.dir, "none", "shown")
			ctx := h.ctx
			ctx.Start = root
			frames := []string{}
			if tt.prototype {
				frames = []string{"main"}
			}
			_, failure := Open(ctx, Flags{Repo: root, Frames: frames, Docs: tt.docs, Prototype: tt.prototype, Given: map[string]bool{}}, []string{".doan/canvases/home.html"})
			if failure == nil || failure.Code != tt.code || ExitCode(failure.Code) != 2 || !strings.Contains(failure.Message, tt.in) {
				t.Fatalf("%+v", failure)
			}
			if len(app.received()) != 0 || len(h.launches) != 0 {
				t.Fatalf("asked the app: %v %v", app.received(), h.launches)
			}
		})
	}
}

// A canvas over the size limit is refused as canvas_unreadable, as it is for --prototype, not read whole into memory.
func TestOpenDocRefusesACanvasOverTheSizeLimit(t *testing.T) {
	root := docProject(t)
	sparse(t, root, ".doan/canvases/huge.html", 50<<20+1)
	h := newLaunchHarness(t)
	app := docOpenedApp(t, h.dir, "none", "shown")
	_, failure := h.openDoc(root, []string{".doan/canvases/huge.html"}, []string{".doan/canvases/home.spec.md"})
	if failure == nil || failure.Code != "canvas_unreadable" || ExitCode(failure.Code) != 2 || !strings.Contains(failure.Message, "over 50.0 MiB") || len(failure.NextSteps) == 0 {
		t.Fatalf("%+v", failure)
	}
	if len(app.received()) != 0 || len(h.launches) != 0 {
		t.Fatalf("asked the app: %v %v", app.received(), h.launches)
	}
}

// Only --doc speaks v16: an earlier app answers with its v1 refusal, which is a version mismatch, never a retry over v4.
func TestOpenDocAppRefusals(t *testing.T) {
	root := docProject(t)
	for _, tt := range []struct {
		reply, code, in string
		exit            int
	}{
		{`{"v":1,"ok":false,"error":{"code":"bad_request","message":"The request is not an app-socket v1 request."}}`, "app_protocol_mismatch", "cannot open documents", 3},
		{`{"v":4,"ok":true,"opened":true,"frame":"none"}`, "app_protocol_mismatch", "cannot open documents", 3},
		{`{"v":16,"ok":true,"opened":true,"frame":"none"}`, "internal_error", "v16", 1},
		{`{"v":16,"ok":false,"error":{"code":"canvas_not_found","message":"m"}}`, "canvas_not_found", ".doan/canvases/home.html", 2},
		{`{"v":16,"ok":false,"error":{"code":"project_not_open","message":"m"}}`, "project_not_open", root, 3},
		{`{"v":16,"ok":false,"error":{"code":"busy","message":"Finish Doan's first run"}}`, "busy", "first run", 5},
	} {
		h := newLaunchHarness(t)
		app := startOnboardingApp(t, h.dir, func(map[string]any) string { return tt.reply })
		_, failure := h.openDoc(root, []string{".doan/canvases/home.html"}, []string{".doan/canvases/home.spec.md"})
		if failure == nil || failure.Code != tt.code || ExitCode(failure.Code) != tt.exit || !strings.Contains(failure.Message, tt.in) {
			t.Errorf("%s: %+v", tt.reply, failure)
		}
		if len(app.received()) != 1 || len(h.launches) != 0 {
			t.Errorf("%s: %d requests, %v", tt.reply, len(app.received()), h.launches)
		}
	}
}

// With Doan closed, --doc launches it like any open and asks again through not_ready.
func TestOpenDocBootstrap(t *testing.T) {
	root := docProject(t)
	h := newLaunchHarness(t)
	var app *onboardingApp
	var mu sync.Mutex
	calls := 0
	h.onLaunch = func() {
		app = startOnboardingApp(t, h.dir, func(map[string]any) string {
			mu.Lock()
			defer mu.Unlock()
			calls++
			if calls <= 2 {
				return `{"v":16,"ok":false,"error":{"code":"not_ready","message":"m"}}`
			}
			return `{"v":16,"ok":true,"opened":true,"frame":"none","doc":"shown"}`
		})
	}
	o, failure := h.openDoc(root, []string{".doan/canvases/home.html"}, []string{".doan/canvases/home.spec.md"})
	if failure != nil || o.Result.(map[string]any)["doc"] != "shown" {
		t.Fatal(o, failure)
	}
	if len(h.launches) != 1 || len(app.received()) != 3 {
		t.Fatal(h.launches, len(app.received()))
	}
	// An app that keeps answering not_ready after the bootstrap is busy.
	h = newLaunchHarness(t)
	startOnboardingApp(t, h.dir, func(map[string]any) string {
		return `{"v":16,"ok":false,"error":{"code":"not_ready","message":"m"}}`
	})
	if _, failure := h.openDoc(root, []string{".doan/canvases/home.html"}, []string{".doan/canvases/home.spec.md"}); failure == nil || failure.Code != "busy" {
		t.Fatal(failure)
	}
}

func TestRunOpenDocFlag(t *testing.T) {
	root := docProject(t)
	failure(t, root, "usage_error", "work", "start", ".doan/canvases/home.html", "--doc", ".doan/canvases/home.spec.md")
}

// The CLI refuses before sending what the app-socket v15 docPath, which v16 shares, would refuse.
func TestOpenDocPathIsTheSchemaPattern(t *testing.T) {
	data, err := os.ReadFile(filepath.Join("..", "..", "..", "schema", "app-socket.v15.schema.json"))
	if err != nil {
		t.Fatal(err)
	}
	var schema struct {
		Defs map[string]struct {
			Pattern string `json:"pattern"`
		} `json:"$defs"`
	}
	if err := json.Unmarshal(data, &schema); err != nil {
		t.Fatal(err)
	}
	if got := schema.Defs["docPath"].Pattern; got != openDocPath.String() {
		t.Fatalf("schema docPath %q, openDocPath %q", got, openDocPath.String())
	}
}
