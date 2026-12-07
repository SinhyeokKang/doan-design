package cli

import (
	"fmt"
	"path/filepath"
	"strings"
	"testing"
)

const appText = "app text that must not reach the agent"

func refusalReply(v int, code string) string {
	return fmt.Sprintf(`{"v":%d,"ok":false,"error":{"code":%q,"message":%q}}`, v, code, appText)
}

// Every render and play refusal but busy is worded by the CLI and names the canvas, project or session it is about
// (ARCHITECTURE §4 'CLI reader').
func TestRenderAndPlayRefusalMessagesAreTheCLIs(t *testing.T) {
	root, _ := webpProject(t)
	t.Setenv("TMPDIR", shortTempDir(t))
	app := startRemoveApp(t)
	putFile(t, root, checkPath, `<head><meta name="doan:canvas" content="home"><meta name="doan:width" content="800"></head><body><div data-doan-frame="home" data-doan-prototype="390x844"></div></body>`)
	render := []string{"render", checkPath, "--frame", "home", "--repo", root}
	open := []string{"play", "open", checkPath, "--frame", "home", "--repo", root}
	click := []string{"play", "s", "click", "#a"}
	shot := []string{"play", "s", "render"}
	noCanvas := "Doan has no canvas " + checkPath + ` in "` + filepath.Base(root) + `"`
	frame := "The frame home in " + checkPath
	const tooLarge = " is larger than 8,191 CSS px on a side"
	// The app answers target_not_found on a session only when a followed link leads nowhere, and closes the session.
	const goneLink = "A link in play session s led to a canvas or frame Doan could not find, so the session closed"
	// start is true when the refusal answers the request itself rather than its status.
	for _, tc := range []struct {
		args  []string
		v     int
		start bool
		code  string
		exit  int
		want  string
	}{
		{render, 13, true, "canvas_not_found", 2, noCanvas},
		{render, 13, true, "bad_token", 3, "Doan rejected the token in its runtime file"},
		{render, 13, false, "canvas_not_found", 2, noCanvas},
		{render, 13, false, "target_not_found", 2, "Doan found no frame home in the canvas it loaded from " + checkPath},
		{render, 13, false, "target_empty", 2, frame + " has no width or height"},
		{render, 13, false, "target_too_large", 2, frame + tooLarge},
		{render, 13, false, "render_failed", 5, "Doan could not render " + checkPath},
		{render, 13, false, "result_expired", 5, "Doan no longer has the image of the frame home in " + checkPath},
		{open, 11, true, "canvas_not_found", 2, noCanvas},
		{open, 11, false, "target_not_found", 2, "Doan found no frame home in the canvas it loaded from " + checkPath},
		{open, 11, false, "target_too_large", 2, frame + tooLarge},
		{open, 11, false, "render_failed", 5, "Doan could not open a play session on " + checkPath},
		{open, 11, false, "result_expired", 5, "Doan no longer has the play session it opened on " + checkPath},
		{click, 11, true, "session_not_found", 2, "Doan has no open play session s"},
		{click, 11, false, "selector_invalid", 2, `The selector "#a" is not a valid CSS selector`},
		{click, 11, false, "selector_not_found", 2, `No element in the current frame of play session s matches the selector "#a"`},
		{click, 11, false, "selector_ambiguous", 2, `More than one element in the current frame of play session s matches the selector "#a"`},
		{click, 11, false, "target_hidden", 2, `The element matching "#a" is not visible in the viewport of play session s`},
		{click, 11, false, "target_not_found", 2, goneLink},
		{click, 11, false, "render_failed", 5, "Doan could not finish the click action in play session s"},
		{click, 11, false, "result_expired", 5, "Doan no longer has the result of the click action in play session s"},
		{shot, 11, true, "session_not_found", 2, "Doan has no open play session s"},
		{shot, 11, false, "target_not_found", 2, goneLink},
		{shot, 11, false, "target_empty", 2, "The current frame of play session s has no width or height"},
		{shot, 11, false, "target_too_large", 2, "The current frame of play session s" + tooLarge},
		{shot, 11, false, "render_failed", 5, "Doan could not render play session s"},
		{shot, 11, false, "result_expired", 5, "Doan no longer has the image of play session s"},
		{[]string{"play", "s", "close"}, 11, true, "session_not_found", 2, "Doan has no open play session s"},
	} {
		if !tc.start {
			app.replies <- fmt.Sprintf(`{"v":%d,"ok":true,"requestId":"job"}`, tc.v)
		}
		app.replies <- refusalReply(tc.v, tc.code)
		code := tc.code
		if code == "bad_token" {
			code = "app_not_running"
		}
		v, exit := runCheckCLI(t, tc.args...)
		// The fake app blocks once its request buffer is full.
		for len(app.lines) > 0 {
			<-app.lines
		}
		e, _ := v["error"].(map[string]any)
		if exit != tc.exit || e["code"] != code || e["message"] != tc.want {
			t.Errorf("%v %s: exit %d code %v\n got %v\nwant %s", tc.args[:3], tc.code, exit, e["code"], e["message"], tc.want)
		}
	}
}

// The follow-up render of --render and the tile transfer name the session or target too.
func TestRenderRefusalMessagesAfterTheFirstJob(t *testing.T) {
	root, _ := webpProject(t)
	t.Setenv("TMPDIR", shortTempDir(t))
	app := startRemoveApp(t)

	app.replies <- jobReply
	app.replies <- fixture11(t, "valid/acted")
	app.replies <- jobReply
	app.replies <- refusalReply(11, "render_failed")
	e := wantCheckError(t, "render_failed", 5, "play", "s", "click", "#a", "--render")
	if want := "The play action succeeded, but the render failed. Doan could not render play session s"; e["message"] != want {
		t.Errorf("got %v\nwant %s", e["message"], want)
	}

	app.replies <- jobReply13
	app.replies <- `{"v":13,"ok":true,"state":"done","width":1,"height":1,"scale":1,"parts":[{"x":0,"y":0,"width":1,"height":1,"bytes":1}]}`
	app.replies <- refusalReply(13, "result_expired")
	e = wantCheckError(t, "result_expired", 5, "render", checkPath, "--element", "login", "--repo", root)
	if want := "Doan no longer has the image of the element login in " + checkPath; e["message"] != want {
		t.Errorf("got %v\nwant %s", e["message"], want)
	}
}

// The session is closed by then, so the next steps say to open another.
func TestPlayGoneLinkSaysToReopen(t *testing.T) {
	t.Setenv("TMPDIR", shortTempDir(t))
	app := startRemoveApp(t)
	app.replies <- jobReply
	app.replies <- refusalReply(11, "target_not_found")
	e := wantCheckError(t, "target_not_found", 2, "play", "s", "click", "#a")
	if !strings.Contains(fmt.Sprint(e["nextSteps"]), "doan play open") {
		t.Fatal(e)
	}
}

// busy keeps the app's text, which alone says what blocks.
func TestRenderBusyKeepsTheAppsMessage(t *testing.T) {
	e := (checkClient{command: "render"}).refusal("status", "busy", appText)
	if e.Code != "busy" || e.Message != appText {
		t.Fatal(e)
	}
}
