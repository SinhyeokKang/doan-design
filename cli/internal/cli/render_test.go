package cli

import (
	"bytes"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"

	"github.com/SinhyeokKang/doan-design/cli/internal/formats"
)

const checkPath = ".doan/canvases/web/home.html"
const jobReply = `{"v":11,"ok":true,"requestId":"job"}`

func fixture11(t *testing.T, name string) string {
	t.Helper()
	b, e := os.ReadFile("../../../schema/fixtures/app-socket-v11/response/" + name + ".json")
	if e != nil {
		t.Fatal(e)
	}
	return strings.TrimSpace(string(b))
}

func queueTiles(t *testing.T, app *removeApp, corrupt bool) [][]byte {
	images := [][]byte{samplePNG(t, 1932, 1), samplePNG(t, 1, 1)}
	if corrupt {
		images[1] = []byte("bad")
	}
	app.replies <- fmt.Sprintf(`{"v":11,"ok":true,"state":"done","width":1933,"height":1,"parts":[{"x":0,"y":0,"width":1932,"height":1,"bytes":%d},{"x":1932,"y":0,"width":1,"height":1,"bytes":%d}]}`, len(images[0]), len(images[1]))
	for i, b := range images {
		app.replies <- fmt.Sprintf(`{"v":11,"ok":true,"part":%d,"offset":0,"data":"%s"}`, i, base64.StdEncoding.EncodeToString(b))
	}
	return images
}

func takeCheckReq(t *testing.T, app *removeApp, op string) map[string]any {
	t.Helper()
	req := app.request(t)
	if err := formats.ValidateRenderCheckRequest(req); err != nil || req["op"] != op || req["token"] != testToken {
		t.Fatalf("%s: %v %v", op, req, err)
	}
	return req
}

func renderRepoFiles(t *testing.T, root string) map[string][32]byte {
	t.Helper()
	files := map[string][32]byte{}
	err := filepath.WalkDir(root, func(path string, d fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		if d.IsDir() {
			files[path] = [32]byte{}
			return nil
		}
		data, err := os.ReadFile(path)
		if err != nil {
			return err
		}
		files[path] = sha256.Sum256(data)
		return nil
	})
	if err != nil {
		t.Fatal(err)
	}
	return files
}

func TestRenderTilesAndPublicOutput(t *testing.T) {
	root, _ := webpProject(t)
	before := renderRepoFiles(t, root)
	t.Cleanup(func() {
		if !reflect.DeepEqual(before, renderRepoFiles(t, root)) {
			t.Error("render changed the repository")
		}
	})
	tmp := shortTempDir(t)
	t.Setenv("TMPDIR", tmp)
	app := startRemoveApp(t)
	for _, text := range []bool{false, true} {
		app.replies <- jobReply
		images := queueTiles(t, app, false)
		args := []string{"render", checkPath, "--repo", root, "--element", "login"}
		if text {
			var out bytes.Buffer
			if Run(args, nil, &out, &out) != 0 || !strings.HasPrefix(out.String(), "Rendered "+checkPath+" element login (1933x1, 2 tiles)\n") || len(strings.Split(strings.TrimSpace(out.String()), "\n")) != 3 || !strings.Contains(out.String(), "login-1.png (0, 0)\n") || !strings.Contains(out.String(), "login-2.png (1932, 0)\n") {
				t.Fatal(out.String())
			}
		} else {
			v, n := runCheckCLI(t, args...)
			if n != 0 {
				t.Fatal(n, v)
			}
			r := v["result"].(map[string]any)
			tiles := r["tiles"].([]any)
			if len(r) != 5 || r["prototype"] != false || r["width"] != float64(1933) || r["height"] != float64(1) || !reflect.DeepEqual(r["target"], map[string]any{"element": "login"}) || len(tiles) != 2 {
				t.Fatal(r)
			}
			for i, item := range tiles {
				tile := item.(map[string]any)
				p := tile["path"].(string)
				b, e := os.ReadFile(p)
				if e != nil || !bytes.Equal(b, images[i]) || len(tile) != 5 || tile["x"] != float64(i*1932) || tile["y"] != float64(0) || !strings.HasPrefix(p, filepath.Join(realPath(t, tmp), "doan-render")+"/") {
					t.Fatal(tile, e)
				}
			}
		}
		req := takeCheckReq(t, app, "render-start")
		if req["root"] != root || req["element"] != "login" || req["path"] != checkPath {
			t.Fatal(req)
		}
		takeCheckReq(t, app, "status")
		for i := 0; i < 2; i++ {
			r := takeCheckReq(t, app, "read")
			if r["part"] != float64(i) || r["offset"] != float64(0) || r["requestId"] != "job" {
				t.Fatal(r)
			}
		}
	}
}

func TestRenderLocalAndWireFailures(t *testing.T) {
	root, _ := webpProject(t)
	tmp := shortTempDir(t)
	t.Setenv("TMPDIR", tmp)
	base := []string{"render", "--repo", root, checkPath, "--frame", "hero"}
	t.Setenv("DOAN_RUNTIME", filepath.Join(tmp, "gone"))
	e := wantCheckError(t, "app_not_running", 3, base...)
	steps := fmt.Sprint(e["nextSteps"])
	for _, s := range []string{"open Doan", "sandbox", "Settings… > About", "report"} {
		if !strings.Contains(steps, s) {
			t.Fatal(steps)
		}
	}
	app := startRemoveApp(t)
	app.replies <- fixture11(t, "invalid/v1-bad-request")
	e = wantCheckError(t, "app_protocol_mismatch", 3, base...)
	if !strings.Contains(fmt.Sprint(e), "update") {
		t.Fatal(e)
	}
	app.replies <- jobReply
	app.replies <- fixture11(t, "valid/refusal-result-expired")
	wantCheckError(t, "result_expired", 5, base...)
	app.replies <- jobReply
	queueTiles(t, app, true)
	wantCheckError(t, "internal_error", 1, base...)
	items, err := os.ReadDir(filepath.Join(tmp, "doan-render"))
	if err != nil || len(items) != 0 {
		t.Fatal(items, err)
	}
	putFile(t, root, checkPath, `<meta name="doan:canvas" content="hi"><div data-doan-frame="hero" data-doan-prototype="9999x2"></div>`)
	wantCheckError(t, "render_refused", 2, base...)
	wantCheckError(t, "viewport_too_large", 2, append(base, "--prototype")...)
	if err := os.Truncate(filepath.Join(root, checkPath), 50*1024*1024+1); err != nil {
		t.Fatal(err)
	}
	wantCheckError(t, "render_too_large", 2, base...)
}

func TestPlayPrototypeWithoutWidth(t *testing.T) {
	root, _ := webpProject(t)
	t.Setenv("TMPDIR", shortTempDir(t))
	app := startRemoveApp(t)
	putFile(t, root, checkPath, `<meta name="doan:canvas" content="home"><div data-doan-frame="home" data-doan-prototype="390x844"></div>`)
	app.replies <- jobReply
	app.replies <- fixture11(t, "valid/opened")
	v, n := runCheckCLI(t, "play", "open", checkPath, "--frame", "home", "--repo", root)
	if n != 0 || v["result"].(map[string]any)["session"] != "session-1" {
		t.Fatal(v)
	}
	r := takeCheckReq(t, app, "play-open")
	if r["width"] != float64(390) || r["height"] != float64(844) {
		t.Fatal(r)
	}
	takeCheckReq(t, app, "status")
	app.replies <- jobReply
	queueTiles(t, app, false)
	v, n = runCheckCLI(t, "render", checkPath, "--frame", "home", "--prototype", "--viewport", "1933x1", "--repo", root)
	if n != 0 || v["result"].(map[string]any)["prototype"] != true {
		t.Fatal(v)
	}
	r = takeCheckReq(t, app, "render-start")
	if !reflect.DeepEqual(r["prototype"], map[string]any{"width": float64(1933), "height": float64(1), "frame": "home"}) {
		t.Fatal(r)
	}
	app.replies <- jobReply
	queueTiles(t, app, false)
	wantCheckError(t, "internal_error", 1, "render", checkPath, "--frame", "home", "--prototype", "--viewport", "1x2", "--repo", root)

}

func TestPlayRendersAfterActionWithoutRepeatingIt(t *testing.T) {
	t.Setenv("TMPDIR", shortTempDir(t))
	app := startRemoveApp(t)
	app.replies <- jobReply
	app.replies <- fixture11(t, "valid/acted-frame-with-tab")
	app.replies <- jobReply
	app.replies <- fixture11(t, "valid/refusal-busy")
	app.replies <- jobReply
	queueTiles(t, app, false)
	v, n := runCheckCLI(t, "play", "session-1", "click", "--render", "--", "-next")
	if n != 0 {
		t.Fatal(v)
	}
	r := v["result"].(map[string]any)
	if r["frame"] != "next\tstep" || len(r) != 5 || len(r["tiles"].([]any)) != 2 || r["link"].(map[string]any)["goto"] != "next\tstep" {
		t.Fatal(r)
	}
	for _, op := range []string{"play-act", "status", "play-render", "status", "play-render", "status", "read", "read"} {
		req := takeCheckReq(t, app, op)
		if op == "play-act" && req["action"].(map[string]any)["selector"] != "-next" {
			t.Fatal(req)
		}
	}
	app.replies <- fixture11(t, "valid/closed")
	v, n = runCheckCLI(t, "play", "session-1", "close")
	if n != 0 {
		t.Fatal(v)
	}
	takeCheckReq(t, app, "play-close")
}

func TestPlayHelpDescribesSessionAndEscaping(t *testing.T) {
	v, _ := runCheckCLI(t, "play", "--help")
	b, _ := json.Marshal(v)
	for _, s := range []string{"click", "type", "key", "hover", "scroll", "viewport", "close", "--render", "--", "reopen"} {
		if !strings.Contains(strings.ToLower(string(b)), s) {
			t.Error(s)
		}
	}
}

func TestRenderDuplicateCanvasAndUnexpectedReplies(t *testing.T) {
	root, _ := webpProject(t)
	t.Setenv("TMPDIR", shortTempDir(t))
	app := startRemoveApp(t)
	putFile(t, root, ".doan/canvases/duplicate.html", `<meta name="doan:canvas" content="home">`)
	args := []string{"render", "--repo", root, checkPath, "--frame", "hero"}
	app.replies <- fixture11(t, "valid/refusal-canvas-not-found")
	e := wantCheckError(t, "canvas_not_found", 2, args...)
	if !strings.Contains(fmt.Sprint(e["nextSteps"]), "duplicate") {
		t.Fatal(e)
	}
	app.replies <- fixture11(t, "valid/opened")
	wantCheckError(t, "internal_error", 1, args...)
	app.replies <- jobReply
	app.replies <- fixture11(t, "valid/acted")
	wantCheckError(t, "internal_error", 1, args...)
	app.replies <- jobReply
	app.replies <- fixture11(t, "valid/refusal-selector-invalid")
	wantCheckError(t, "internal_error", 1, args...)
}
func TestPlayStatusFailuresAndRecovery(t *testing.T) {
	t.Setenv("TMPDIR", shortTempDir(t))
	app := startRemoveApp(t)
	for _, tc := range []struct {
		code, step string
		exit       int
	}{{"selector_invalid", "selector", 2}, {"selector_not_found", "selector", 2}, {"selector_ambiguous", "selector", 2}, {"target_hidden", "scroll", 2}, {"session_not_found", "play open", 2}, {"bad_action", "", 1}} {
		app.replies <- jobReply
		app.replies <- fixture11(t, "valid/refusal-"+strings.ReplaceAll(tc.code, "_", "-"))
		e := wantCheckError(t, mapPublicCode(tc.code), tc.exit, "play", "s", "click", "#a")
		if !strings.Contains(fmt.Sprint(e["nextSteps"]), tc.step) {
			t.Fatal(e)
		}
	}
}
func mapPublicCode(s string) string {
	if s == "bad_action" {
		return "internal_error"
	}
	return s
}
