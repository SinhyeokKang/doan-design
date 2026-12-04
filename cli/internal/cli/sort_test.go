package cli

import (
	"bytes"
	"encoding/json"
	"io"
	"net"
	"path/filepath"
	"reflect"
	"strings"
	"syscall"
	"testing"
	"time"

	"github.com/SinhyeokKang/doan-design/cli/internal/formats"
)

func runSort(t *testing.T, root string, args ...string) (map[string]any, int) {
	t.Helper()
	var out, errout bytes.Buffer
	code := Run(append(append([]string{"sort"}, args...), "--repo", root, "--json"), strings.NewReader(""), &out, &errout)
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

func sortCode(t *testing.T, root, code string, args ...string) map[string]any {
	t.Helper()
	v, exit := runSort(t, root, args...)
	if v["ok"] != false || v["error"].(map[string]any)["code"] != code || exit != ExitCode(code) {
		t.Fatalf("%v: exit %d, %v; want %s", args, exit, v, code)
	}
	return v["error"].(map[string]any)
}

func sortProject(t *testing.T) string {
	t.Helper()
	root := realPath(t, initialized(t))
	putFile(t, root, ".doan/ds/inputs/text.html", validCanvas)
	return root
}

func TestSortChangesAndReadsOverV12(t *testing.T) {
	root := sortProject(t)
	app := startRemoveApp(t)
	for _, order := range []string{"name", "name-desc", "edited"} {
		app.replies <- `{"v":12,"ok":true,"order":"` + order + `","own":true}`
		v, exit := runSort(t, root, ".doan/ds", order)
		if exit != 0 || !reflect.DeepEqual(v["result"], map[string]any{"order": order, "own": true}) {
			t.Fatal(exit, v)
		}
		req := app.request(t)
		if !reflect.DeepEqual(req, map[string]any{"v": float64(12), "token": testToken, "root": root, "path": ".doan/ds", "order": order}) {
			t.Fatal(req)
		}
		if err := formats.ValidateSortV12Request(req); err != nil {
			t.Fatal(err)
		}
		app.silent(t)
	}
	// Without an order it reads, sends no order field, and returns name-desc as the menu stored it.
	app.replies <- `{"v":12,"ok":true,"order":"name-desc","own":false}`
	v, exit := runSort(t, root, filepath.Join(root, ".doan/ds/inputs")+"/")
	if exit != 0 || !reflect.DeepEqual(v["result"], map[string]any{"order": "name-desc", "own": false}) {
		t.Fatal(exit, v)
	}
	if req := app.request(t); !reflect.DeepEqual(req, map[string]any{"v": float64(12), "token": testToken, "root": root, "path": ".doan/ds/inputs"}) {
		t.Fatal(req)
	}
}

const earlierAppRefusalLine = `{"v":1,"ok":false,"error":{"code":"bad_request","message":"The request is not an app-socket v1 request."}}`

// An app from before v12 refuses v12 on its v1 path and changed nothing, so a read or a set of name or edited asks
// once more over v9, with the same fields.
func TestSortAsksAnEarlierAppOnceOverV9(t *testing.T) {
	root := sortProject(t)
	app := startRemoveApp(t)
	for _, tt := range []struct {
		args  []string
		order string
		reply string
		want  map[string]any
	}{
		{[]string{".doan/ds", "name"}, "name", `{"v":9,"ok":true,"order":"name","own":true}`, map[string]any{"order": "name", "own": true}},
		{[]string{".doan/ds", "edited"}, "edited", `{"v":9,"ok":true,"order":"edited","own":false}`, map[string]any{"order": "edited", "own": false}},
		{[]string{".doan/ds"}, "", `{"v":9,"ok":true,"order":"name","own":false}`, map[string]any{"order": "name", "own": false}},
	} {
		app.replies <- earlierAppRefusalLine
		app.replies <- tt.reply
		v, exit := runSort(t, root, tt.args...)
		if exit != 0 || !reflect.DeepEqual(v["result"], tt.want) {
			t.Fatal(tt.args, exit, v)
		}
		first, second := app.request(t), app.request(t)
		if first["v"] != float64(12) || second["v"] != float64(9) {
			t.Fatal(first, second)
		}
		delete(first, "v")
		delete(second, "v")
		if !reflect.DeepEqual(first, second) || (tt.order == "") != (second["order"] == nil) {
			t.Fatal(first, second)
		}
		app.silent(t)
	}
	// The v9 answer decides: a second refusal or any failure is reported, never asked a third time.
	app.replies <- earlierAppRefusalLine
	app.replies <- earlierAppRefusalLine
	sortCode(t, root, "app_protocol_mismatch", ".doan/ds", "name")
	app.request(t)
	app.request(t)
	app.silent(t)
	app.replies <- earlierAppRefusalLine
	app.replies <- `{"v":9,"ok":false,"error":{"code":"not_ready","message":"Doan is still starting. Try again shortly."}}`
	sortCode(t, root, "not_ready", ".doan/ds")
	app.request(t)
	app.request(t)
	app.silent(t)
}

// v9 cannot carry name-desc, so an earlier app's refusal ends a name-desc set with the update step.
func TestSortNameDescToAnEarlierAppIsAVersionMismatch(t *testing.T) {
	root := sortProject(t)
	app := startRemoveApp(t)
	app.replies <- earlierAppRefusalLine
	failure := sortCode(t, root, "app_protocol_mismatch", ".doan/ds", "name-desc")
	if !reflect.DeepEqual(stringsOf(failure["nextSteps"]), []string{"Ask the user to update Doan and the doan CLI to matching versions"}) {
		t.Fatal(failure)
	}
	app.request(t)
	app.silent(t)
}

// Any other answer may follow a change the app made, or is not a refusal of the version: no second request.
func TestSortAsksOnceOnAnyOtherAnswer(t *testing.T) {
	root := sortProject(t)
	app := startRemoveApp(t)
	for reply, code := range map[string]string{
		`{"v":12,"ok":false,"error":{"code":"bad_request","message":"The request is not an app-socket v12 request."}}`: "internal_error",
		`{"v":12,"ok":false,"error":{"code":"not_ready","message":"Doan did not answer in time. Try again shortly."}}`: "not_ready",
		`{"v":12,"ok":false,"error":{"code":"busy","message":"A dialog is open in Doan. Close it, then try again."}}`:  "busy",
		`{"v":1,"ok":false,"error":{"code":"bad_token","message":"The token does not match this app."}}`:               "app_protocol_mismatch",
		`{"v":9,"ok":true,"order":"name","own":true}`:                                                                  "app_protocol_mismatch",
		`not json`: "internal_error",
		`{"v":12,"ok":true,"order":"edited","own":true}`: "internal_error",
		// The app quits after reading the request.
		"": "app_not_running",
	} {
		app.replies <- reply
		sortCode(t, root, code, ".doan/ds", "name")
		app.request(t)
		app.silent(t)
	}
}

// A reply that never comes within the deadline is no refusal either: one dial only.
func TestSortAsksOnceOnATimeout(t *testing.T) {
	root := sortProject(t)
	runtime := filepath.Join(t.TempDir(), "runtime.json")
	putFile(t, filepath.Dir(runtime), filepath.Base(runtime), runtimeJSON("/tmp/doan-test/app.sock"))
	dials := 0
	ctx := Context{Start: root, RuntimePath: runtime,
		// The request is sent and read; the deadline passes while the CLI waits for a reply.
		Now: func() time.Time { return time.Now().Add(100*time.Millisecond - activeTimeout) },
		Dial: func(string, time.Time) (net.Conn, error) {
			dials++
			app, cli := net.Pipe()
			go func() { _, _ = io.Copy(io.Discard, app) }()
			t.Cleanup(func() { app.Close() })
			return cli, nil
		},
	}
	if _, failure := Sort(ctx, Flags{Repo: root}, []string{".doan/ds", "name"}); failure == nil || failure.Code == "app_protocol_mismatch" || dials != 1 {
		t.Fatal(dials, failure)
	}
}

func TestSortHumanOutput(t *testing.T) {
	root := sortProject(t)
	app := startRemoveApp(t)
	app.replies <- `{"v":12,"ok":true,"order":"edited","own":true}`
	var out, errout bytes.Buffer
	if code := Run([]string{"sort", ".doan/ds/inputs", "edited", "--repo", root}, strings.NewReader(""), &out, &errout); code != 0 || errout.Len() != 0 {
		t.Fatal(code, errout.String())
	}
	if out.String() != "Sorted .doan/ds/inputs by last edited in Doan's sidebar\n" {
		t.Fatalf("%q", out.String())
	}
	app.request(t)
}

func TestSortAppRefusals(t *testing.T) {
	root := sortProject(t)
	app := startRemoveApp(t)
	for answer, code := range map[string]string{
		"bad_token":        "app_not_running",
		"project_not_open": "project_not_open",
		"busy":             "busy",
		"not_ready":        "not_ready",
		"folder_not_found": "folder_not_found",
	} {
		app.replies <- `{"v":12,"ok":false,"error":{"code":"` + answer + `","message":"Doan is still loading a project. Try again shortly."}}`
		failure := sortCode(t, root, code, ".doan/ds/inputs", "name")
		steps := strings.Join(stringsOf(failure["nextSteps"]), "\n")
		if steps == "" || strings.Contains(steps, "doan open") {
			t.Errorf("%s: %v", answer, failure)
		}
		app.request(t)
	}
	if _, exit := func() (map[string]any, int) {
		app.replies <- `{"v":12,"ok":false,"error":{"code":"folder_not_found","message":"m"}}`
		defer app.request(t)
		return runSort(t, root, ".doan/ds/gone", "name")
	}(); exit != 2 {
		t.Fatalf("folder_not_found exit %d", exit)
	}
	// The app quits after reading the request.
	app.replies <- ""
	sortCode(t, root, "app_not_running", ".doan/ds")
	app.request(t)
}

func TestSortInputErrorsAskNothing(t *testing.T) {
	root := sortProject(t)
	app := startRemoveApp(t)
	for _, args := range [][]string{
		{},
		{".doan/ds", "name", "extra"},
		{".doan/ds", "newest"},
		{".doan/ds/inputs/text.html", "name"},
		{".doan/ds/.hidden", "name"},
		{".doan/ds//inputs"},
		{".doan/assets"},
		{".doan"},
		{"/elsewhere/.doan/ds"},
		{".doan/ds/../../.doan/ds/inputs", "name"},
		{".doan//ds/inputs", "name"},
		{".doan/ds", "--frame", "main"},
		{".doan/ds", "--message", "x"},
		{".doan/ds", "--force"},
	} {
		sortCode(t, root, "usage_error", args...)
	}
	app.silent(t)
}

func TestSortRuntime(t *testing.T) {
	root := sortProject(t)
	t.Setenv("DOAN_RUNTIME", "relative/runtime.json")
	sortCode(t, root, "usage_error", ".doan/ds")

	t.Setenv("DOAN_RUNTIME", filepath.Join(t.TempDir(), "none.json"))
	failure := sortCode(t, root, "app_not_running", ".doan/ds", "name")
	requireRecoveryOrder(t, stringsOf(failure["nextSteps"]), [][]string{
		{"Ask the user to open Doan", "`doan sort`"},
		{"If Doan is open, a sandbox may block this shell from its socket", "outside the sandbox", "approval"},
		{"If it still fails", "Applications", "Settings… > About"},
	})
}

// A sort is a view setting: with no app there is nothing to change, so the command never opens one.
func TestSortNeverLaunches(t *testing.T) {
	root := sortProject(t)
	ctx := Context{Start: root, Now: time.Now,
		RuntimePath: filepath.Join(t.TempDir(), "none.json"),
		Dial:        func(string, time.Time) (net.Conn, error) { return nil, syscall.ECONNREFUSED },
		Executable:  func() (string, error) { t.Fatal("looked for the app bundle"); return "", nil },
		Launch:      func(string, bool) error { t.Fatal("launched the app"); return nil },
		Sleep:       func(time.Duration) { t.Fatal("waited for the app") },
	}
	for _, runtime := range []string{"", "present"} {
		if runtime != "" {
			putFile(t, filepath.Dir(ctx.RuntimePath), filepath.Base(ctx.RuntimePath), runtimeJSON("/tmp/doan-test/gone.sock"))
		}
		if _, failure := Sort(ctx, Flags{Repo: root}, []string{".doan/ds", "name"}); failure == nil || failure.Code != "app_not_running" {
			t.Fatal(failure)
		}
	}
}

// An agent in an app conversation may sort when the person asks (POSTMORTEM 2026-11-18): the CLI dials as it does
// in a terminal, under whatever runtime file DOAN_RUNTIME names, unlike remove and onboarding.
func TestSortInAnAppConversationReachesTheApp(t *testing.T) {
	root := sortProject(t)
	app := startRemoveApp(t)
	t.Setenv("DOAN_APP_CONVERSATION", "1")
	t.Setenv("DOAN_HANDOFF", testHandoffKey)
	app.replies <- `{"v":12,"ok":true,"order":"name","own":true}`
	if v, exit := runSort(t, root, ".doan/ds", "name"); exit != 0 || v["ok"] != true {
		t.Fatal(exit, v)
	}
	app.request(t)
}

func TestSortIsInTheUsage(t *testing.T) {
	if !strings.Contains(usage, "\n  sort <group or folder path> [name|name-desc|edited]\n") {
		t.Fatalf("usage misses sort:\n%s", usage)
	}
}
