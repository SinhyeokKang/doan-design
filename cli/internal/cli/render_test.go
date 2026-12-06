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
	"time"

	"github.com/SinhyeokKang/doan-design/cli/internal/formats"
)

const checkPath = ".doan/canvases/web/home.html"
const jobReply = `{"v":11,"ok":true,"requestId":"job"}`
const jobReply13 = `{"v":13,"ok":true,"requestId":"job"}`

func fixture11(t *testing.T, name string) string {
	t.Helper()
	b, e := os.ReadFile("../../../schema/fixtures/app-socket-v11/response/" + name + ".json")
	if e != nil {
		t.Fatal(e)
	}
	return strings.TrimSpace(string(b))
}

func fixture13(t *testing.T, name string) string {
	t.Helper()
	b, e := os.ReadFile("../../../schema/fixtures/app-socket-v13/response/" + name + ".json")
	if e != nil {
		t.Fatal(e)
	}
	return strings.TrimSpace(string(b))
}

func queueTiles(t *testing.T, app *removeApp, corrupt bool) [][]byte {
	return queueTilesV(t, app, corrupt, 11, 0)
}

// queueTilesV answers a done reply of v, with a scale when it is nonzero, and both parts' only chunk.
func queueTilesV(t *testing.T, app *removeApp, corrupt bool, v, scale int) [][]byte {
	images := [][]byte{samplePNG(t, 1932, 1), samplePNG(t, 1, 1)}
	if corrupt {
		images[1] = []byte("bad")
	}
	scaleField := ""
	if scale != 0 {
		scaleField = fmt.Sprintf(`,"scale":%d`, scale)
	}
	app.replies <- fmt.Sprintf(`{"v":%d,"ok":true,"state":"done","width":1933,"height":1%s,"parts":[{"x":0,"y":0,"width":1932,"height":1,"bytes":%d},{"x":1932,"y":0,"width":1,"height":1,"bytes":%d}]}`, v, scaleField, len(images[0]), len(images[1]))
	for i, b := range images {
		app.replies <- fmt.Sprintf(`{"v":%d,"ok":true,"part":%d,"offset":0,"data":"%s"}`, v, i, base64.StdEncoding.EncodeToString(b))
	}
	return images
}

// queueOneTile answers a v13 done reply of one w×h tile at scale and its only chunk.
func queueOneTile(t *testing.T, app *removeApp, w, h, scale int) []byte {
	image := samplePNG(t, w, h)
	app.replies <- fmt.Sprintf(`{"v":13,"ok":true,"state":"done","width":%d,"height":%d,"scale":%d,"parts":[{"x":0,"y":0,"width":%d,"height":%d,"bytes":%d}]}`, w, h, scale, w, h, len(image))
	app.replies <- fmt.Sprintf(`{"v":13,"ok":true,"part":0,"offset":0,"data":"%s"}`, base64.StdEncoding.EncodeToString(image))
	return image
}

func takeCheckReq(t *testing.T, app *removeApp, op string) map[string]any {
	t.Helper()
	return takeCheckReqV(t, app, op, 11)
}

func takeCheckReqV(t *testing.T, app *removeApp, op string, v int) map[string]any {
	t.Helper()
	req := app.request(t)
	validate := formats.ValidateRenderCheckRequest
	if v == 13 {
		validate = formats.ValidateRenderCheckV13Request
	}
	if err := validate(req); err != nil || req["op"] != op || req["token"] != testToken {
		t.Fatalf("v%d %s: %v %v", v, op, req, err)
	}
	return req
}

func noMoreRequests(t *testing.T, app *removeApp) {
	t.Helper()
	select {
	case extra := <-app.lines:
		t.Fatalf("unexpected request: %s", extra)
	case <-time.After(100 * time.Millisecond):
	}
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
		app.replies <- jobReply13
		images := queueTilesV(t, app, false, 13, 1)
		args := []string{"render", checkPath, "--repo", root, "--element", "login"}
		if text {
			var out bytes.Buffer
			if Run(args, nil, &out, &out) != 0 || !strings.HasPrefix(out.String(), "Rendered "+checkPath+" element login (1933x1 px at 1x, 2 tiles)\n") || len(strings.Split(strings.TrimSpace(out.String()), "\n")) != 3 || !strings.Contains(out.String(), "login-1.png (0, 0)\n") || !strings.Contains(out.String(), "login-2.png (1932, 0)\n") {
				t.Fatal(out.String())
			}
		} else {
			v, n := runCheckCLI(t, args...)
			if n != 0 {
				t.Fatal(n, v)
			}
			r := v["result"].(map[string]any)
			tiles := r["tiles"].([]any)
			if len(r) != 6 || r["scale"] != float64(1) || r["prototype"] != false || r["width"] != float64(1933) || r["height"] != float64(1) || !reflect.DeepEqual(r["target"], map[string]any{"element": "login"}) || len(tiles) != 2 {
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
		req := takeCheckReqV(t, app, "render-start", 13)
		if req["root"] != root || req["element"] != "login" || req["path"] != checkPath {
			t.Fatal(req)
		}
		takeCheckReqV(t, app, "status", 13)
		for i := 0; i < 2; i++ {
			r := takeCheckReqV(t, app, "read", 13)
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
	// An app from before v11 refuses v13 and then v11 on its v1 path.
	app.replies <- fixture13(t, "invalid/v1-bad-request")
	app.replies <- fixture13(t, "invalid/v1-bad-request")
	e = wantCheckError(t, "app_protocol_mismatch", 3, base...)
	if !strings.Contains(fmt.Sprint(e), "update") {
		t.Fatal(e)
	}
	app.replies <- jobReply13
	app.replies <- fixture13(t, "valid/refusal-result-expired")
	wantCheckError(t, "result_expired", 5, base...)
	app.replies <- jobReply13
	queueTilesV(t, app, true, 13, 1)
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
	app.replies <- jobReply13
	queueTilesV(t, app, false, 13, 1)
	v, n = runCheckCLI(t, "render", checkPath, "--frame", "home", "--prototype", "--viewport", "1933x1", "--repo", root)
	if n != 0 || v["result"].(map[string]any)["prototype"] != true || v["result"].(map[string]any)["scale"] != float64(1) {
		t.Fatal(v)
	}
	r = takeCheckReqV(t, app, "render-start", 13)
	if !reflect.DeepEqual(r["prototype"], map[string]any{"width": float64(1933), "height": float64(1), "frame": "home"}) {
		t.Fatal(r)
	}
	app.replies <- jobReply13
	queueTilesV(t, app, false, 13, 1)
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
	app.replies <- `{"v":13,"ok":false,"error":{"code":"canvas_not_found","message":"x"}}`
	e := wantCheckError(t, "canvas_not_found", 2, args...)
	if !strings.Contains(fmt.Sprint(e["nextSteps"]), "duplicate") {
		t.Fatal(e)
	}
	app.replies <- fixture13(t, "invalid/opened")
	wantCheckError(t, "internal_error", 1, args...)
	app.replies <- jobReply13
	app.replies <- fixture13(t, "invalid/scale-missing")
	wantCheckError(t, "internal_error", 1, args...)
	app.replies <- jobReply13
	app.replies <- `{"v":13,"ok":false,"error":{"code":"selector_invalid","message":"x"}}`
	wantCheckError(t, "internal_error", 1, args...)
	// A v13 render answered in v11 is another protocol, not an earlier app's v1 refusal.
	app.replies <- jobReply
	wantCheckError(t, "app_protocol_mismatch", 3, args...)
	app.replies <- jobReply13
	app.replies <- fixture11(t, "valid/render-done")
	wantCheckError(t, "app_protocol_mismatch", 3, args...)
}

func TestRenderScaleInTextAndJSON(t *testing.T) {
	root, _ := webpProject(t)
	t.Setenv("TMPDIR", shortTempDir(t))
	app := startRemoveApp(t)
	args := []string{"render", checkPath, "--repo", root, "--element", "login"}
	app.replies <- jobReply13
	queueOneTile(t, app, 200, 80, 2)
	var out bytes.Buffer
	if Run(args, nil, &out, &out) != 0 || !strings.HasPrefix(out.String(), "Rendered "+checkPath+" element login (200x80 px at 2x, 1 tile)\n") || !strings.Contains(out.String(), "login-1.png (0, 0)") {
		t.Fatal(out.String())
	}
	app.replies <- jobReply13
	queueOneTile(t, app, 200, 80, 2)
	v, n := runCheckCLI(t, args...)
	r, _ := v["result"].(map[string]any)
	if n != 0 || r["scale"] != float64(2) || r["width"] != float64(200) || r["height"] != float64(80) || len(r["tiles"].([]any)) != 1 {
		t.Fatal(n, v)
	}
}

// An app from before v13 answers its v1 bad_request and changes nothing, so the same render-start goes once more over
// v11 and the result is 1×.
func TestRenderAsksAnEarlierAppOnceMoreOverV11(t *testing.T) {
	root, _ := webpProject(t)
	t.Setenv("TMPDIR", shortTempDir(t))
	app := startRemoveApp(t)
	for _, text := range []bool{false, true} {
		app.replies <- fixture13(t, "invalid/v1-bad-request")
		app.replies <- jobReply
		queueTiles(t, app, false)
		args := []string{"render", checkPath, "--repo", root, "--frame", "hero"}
		if text {
			var out bytes.Buffer
			if Run(args, nil, &out, &out) != 0 || !strings.HasPrefix(out.String(), "Rendered "+checkPath+" frame hero (1933x1 px at 1x, 2 tiles)\n") {
				t.Fatal(out.String())
			}
		} else {
			v, n := runCheckCLI(t, args...)
			if r, _ := v["result"].(map[string]any); n != 0 || r["scale"] != float64(1) {
				t.Fatal(n, v)
			}
		}
		first := takeCheckReqV(t, app, "render-start", 13)
		again := takeCheckReq(t, app, "render-start")
		delete(first, "v")
		delete(again, "v")
		if !reflect.DeepEqual(first, again) {
			t.Fatal(first, again)
		}
		takeCheckReq(t, app, "status")
		takeCheckReq(t, app, "read")
		takeCheckReq(t, app, "read")
		noMoreRequests(t, app)
	}
}

func TestRenderRetriesOverV11OnlyForTheEarlierAppRefusal(t *testing.T) {
	root, _ := webpProject(t)
	t.Setenv("TMPDIR", shortTempDir(t))
	app := startRemoveApp(t)
	args := []string{"render", checkPath, "--repo", root, "--frame", "hero"}
	for _, tc := range []struct{ reply, code string }{
		{`{"v":1,"ok":false,"error":{"code":"bad_request","message":"Doan could not handle this request."}}`, "app_protocol_mismatch"},
		{fixture13(t, "valid/refusal-bad-request"), "internal_error"},
		{fixture13(t, "valid/refusal-busy"), "busy"},
		{`{"v":13,"ok":true`, "internal_error"},
		{fixture13(t, "invalid/scale-missing"), "internal_error"},
	} {
		app.replies <- tc.reply
		if tc.code == "busy" {
			// busy is retried as the same v13 request, never as v11.
			app.replies <- fixture13(t, "valid/refusal-target-not-found")
			wantCheckError(t, "internal_error", 1, args...)
			takeCheckReqV(t, app, "render-start", 13)
			takeCheckReqV(t, app, "render-start", 13)
		} else {
			wantCheckError(t, tc.code, map[string]int{"app_protocol_mismatch": 3, "internal_error": 1}[tc.code], args...)
			takeCheckReqV(t, app, "render-start", 13)
		}
		noMoreRequests(t, app)
	}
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

// The CLI names the folder itself: the app's text carries no path, yet the next steps tell the agent to compare it.
func TestRenderAndPlayProjectNotOpenNamesTheFolder(t *testing.T) {
	root, _ := webpProject(t)
	t.Setenv("TMPDIR", shortTempDir(t))
	app := startRemoveApp(t)
	putFile(t, root, checkPath, `<head><meta name="doan:canvas" content="home"><meta name="doan:width" content="800"></head><body><div data-doan-frame="home" data-doan-prototype="390x844"></div></body>`)
	want := `Doan does not have the folder "` + root + `" open`
	app.replies <- `{"v":13,"ok":false,"error":{"code":"project_not_open","message":"project not open"}}`
	app.replies <- `{"v":11,"ok":false,"error":{"code":"project_not_open","message":"project not open"}}`
	for _, args := range [][]string{
		{"render", checkPath, "--frame", "home", "--repo", root},
		{"play", "open", checkPath, "--frame", "home", "--repo", root},
	} {
		e := wantCheckError(t, "project_not_open", 3, args...)
		if e["message"] != want || !strings.Contains(fmt.Sprint(e["nextSteps"]), "path in the message") {
			t.Fatalf("%v: %v", args, e)
		}
	}
}

// A relative DOAN_RUNTIME is a usage error before the repository and canvas are read, as for every app command.
func TestRenderAndPlayRuntimeIsCheckedBeforeTheCanvas(t *testing.T) {
	root, _ := webpProject(t)
	t.Setenv("TMPDIR", shortTempDir(t))
	t.Setenv("DOAN_RUNTIME", "relative/runtime.json")
	for _, args := range [][]string{
		{"render", ".doan/canvases/web/missing.html", "--frame", "hero", "--repo", root},
		{"play", "open", ".doan/canvases/web/missing.html", "--frame", "hero", "--repo", root},
		{"play", "session-1", "close"},
	} {
		e := wantCheckError(t, "usage_error", 2, args...)
		if !strings.Contains(fmt.Sprint(e["message"]), "DOAN_RUNTIME") {
			t.Fatalf("%v: %v", args, e)
		}
	}
}
