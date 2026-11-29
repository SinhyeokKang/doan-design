package cli

import (
	"bytes"
	"encoding/json"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"

	"github.com/SinhyeokKang/doan-design/cli/internal/formats"
)

func sortFixture(t *testing.T, kind, name string) []byte {
	t.Helper()
	b, err := os.ReadFile(filepath.Join("..", "..", "..", "schema", "fixtures", "app-socket-v9", "response", kind, name))
	if err != nil {
		t.Fatal(err)
	}
	var compact bytes.Buffer
	if err := json.Compact(&compact, b); err != nil {
		t.Fatal(err)
	}
	return compact.Bytes()
}

func TestSortInput(t *testing.T) {
	for _, tt := range []struct {
		args        []string
		path, order string
	}{
		{[]string{".doan/ds", "name"}, ".doan/ds", "name"},
		{[]string{".doan/canvases/web", "edited"}, ".doan/canvases/web", "edited"},
		{[]string{".doan/ds"}, ".doan/ds", ""},
	} {
		path, order, failure := sortInput(tt.args)
		if failure != nil || path != tt.path || order != tt.order {
			t.Errorf("%v: %q %q %v", tt.args, path, order, failure)
		}
	}
	for _, args := range [][]string{nil, {}, {".doan/ds", "name", "extra"}, {".doan/ds", "Name"}, {".doan/ds", "newest"}, {".doan/ds", ""}, {".doan/ds", "last-edited"}} {
		if _, _, failure := sortInput(args); failure == nil || failure.Code != "usage_error" {
			t.Errorf("%q: %v", args, failure)
		}
	}
}

// sortTarget takes what an agent types: a group directory or a folder below it, relative or absolute inside the root,
// with one trailing slash at most. The wire form is the schema's: repo-relative, no trailing slash.
func TestSortTarget(t *testing.T) {
	root := realPath(t, t.TempDir())
	putFile(t, root, ".doan/ds/inputs/text.html", validCanvas)
	for given, want := range map[string]string{
		".doan/ds":                      ".doan/ds",
		".doan/ds/":                     ".doan/ds",
		".doan/canvases":                ".doan/canvases",
		".doan/ds/inputs":               ".doan/ds/inputs",
		".doan/ds/inputs/":              ".doan/ds/inputs",
		".doan/canvases/web/checkout":   ".doan/canvases/web/checkout",
		".doan/canvases/My Pages":       ".doan/canvases/My Pages",
		"./.doan/ds":                    ".doan/ds",
		filepath.Join(root, ".doan/ds"): ".doan/ds",
		filepath.Join(root, ".doan/ds/inputs") + "/": ".doan/ds/inputs",
		// A folder that does not exist is the app's folder_not_found, not a spelling error.
		".doan/ds/missing": ".doan/ds/missing",
	} {
		got, err := sortTarget(root, given)
		if err != nil || got != want {
			t.Errorf("%q: %q %v; want %q", given, got, err, want)
		}
	}
	for _, given := range []string{
		"", ".doan", ".doan/", ".doan/assets", ".doan/config.json", "src", "src/components",
		".doan/ds/.hidden", ".doan/canvases/web/.drafts", ".doan/ds/./inputs", ".doan/ds/inputs/..", ".doan/ds/..",
		".doan/ds//inputs", ".doan/ds//", ".doan/ds/inputs//",
		".doan/ds/inputs/text.html", ".doan/canvases/home.html",
		"/elsewhere/.doan/ds", filepath.Join(root, "..", "other", ".doan", "ds"),
		// Cleaning would turn these into a valid folder; the typed spelling is what the schema judges.
		".doan/ds/../../.doan/ds/inputs", ".doan//ds/inputs", ".doan/./ds/inputs", "./.doan/ds/../ds/inputs",
		root + "/.doan//ds/inputs", root + "/.doan/ds/../ds/inputs", root + "/./.doan/ds", root + "//.doan/ds",
		`.doan\ds`,
	} {
		if got, err := sortTarget(root, given); err == nil {
			t.Errorf("%q: accepted as %q", given, got)
		}
	}
}

// The CLI checks the folder path before it asks the app, so its rule must be the schema's: the same pattern, and a
// path the schema's `not` refuses (a canvas file) refused here too.
func TestSortPathRuleMatchesTheSchema(t *testing.T) {
	data, err := os.ReadFile(filepath.Join("..", "..", "..", "schema", "app-socket.v9.schema.json"))
	if err != nil {
		t.Fatal(err)
	}
	var schema struct {
		Defs struct {
			Request struct {
				Properties struct {
					Path struct {
						Pattern string `json:"pattern"`
						Not     struct {
							Pattern string `json:"pattern"`
						} `json:"not"`
					} `json:"path"`
				} `json:"properties"`
			} `json:"request"`
		} `json:"$defs"`
	}
	if err := json.Unmarshal(data, &schema); err != nil {
		t.Fatal(err)
	}
	if got := schema.Defs.Request.Properties.Path.Pattern; got == "" || got != sortFolderPath.String() {
		t.Fatalf("schema path pattern %q, CLI pattern %q", got, sortFolderPath.String())
	}
	if got := schema.Defs.Request.Properties.Path.Not.Pattern; got == "" || got != sortCanvasName.String() {
		t.Fatalf("schema refused pattern %q, CLI pattern %q", got, sortCanvasName.String())
	}
	seen := 0
	for _, kind := range []string{"valid", "invalid"} {
		dir := filepath.Join("..", "..", "..", "schema", "fixtures", "app-socket-v9", "request", kind)
		entries, err := os.ReadDir(dir)
		if err != nil {
			t.Fatal(err)
		}
		for _, entry := range entries {
			if kind == "invalid" && !strings.HasPrefix(entry.Name(), "path-") {
				continue
			}
			b, err := os.ReadFile(filepath.Join(dir, entry.Name()))
			if err != nil {
				t.Fatal(err)
			}
			var request struct {
				Path *string `json:"path"`
			}
			if err := json.Unmarshal(b, &request); err != nil || request.Path == nil {
				continue
			}
			if got := sortWirePath(*request.Path); got != (kind == "valid") {
				t.Errorf("%s/%s: path %q taken %v", kind, entry.Name(), *request.Path, got)
			}
			seen++
		}
	}
	if seen < 10 {
		t.Fatalf("only %d path fixtures", seen)
	}
}

func TestSortRequest(t *testing.T) {
	for _, tt := range []struct {
		order string
		want  map[string]any
	}{
		{"name", map[string]any{"v": 9, "root": "/Users/me/repo", "path": ".doan/ds", "order": "name"}},
		{"edited", map[string]any{"v": 9, "root": "/Users/me/repo", "path": ".doan/ds", "order": "edited"}},
		// No order reads; the field is absent, not empty.
		{"", map[string]any{"v": 9, "root": "/Users/me/repo", "path": ".doan/ds"}},
	} {
		got := sortRequest("/Users/me/repo", ".doan/ds", tt.order)
		if !reflect.DeepEqual(got, tt.want) {
			t.Fatal(got)
		}
		var probe any
		if err := json.Unmarshal(wireLine(t, got), &probe); err != nil {
			t.Fatal(err)
		}
		if err := formats.ValidateSortRequest(probe); err != nil {
			t.Fatal(tt.order, err)
		}
	}
}

func TestSortReply(t *testing.T) {
	read := sortQuery{root: "/Users/me/repo", path: ".doan/ds/inputs", order: ""}
	got, failure := sortReply(sortFixture(t, "valid", "read-edited-inherited.json"), read, nil)
	if failure != nil || !reflect.DeepEqual(got, map[string]any{"order": "edited", "own": false}) {
		t.Fatal(got, failure)
	}
	set := sortQuery{root: "/Users/me/repo", path: ".doan/ds", order: "name"}
	got, failure = sortReply(sortFixture(t, "valid", "sorted-name-own.json"), set, nil)
	if failure != nil || !reflect.DeepEqual(got, map[string]any{"order": "name", "own": true}) {
		t.Fatal(got, failure)
	}
	for _, tt := range []struct {
		file, code string
		exit       int
	}{
		{"error-bad-token.json", "app_not_running", 3},
		{"error-bad-request.json", "internal_error", 1},
		{"error-project-not-open.json", "project_not_open", 3},
		{"error-busy.json", "busy", 5},
		{"error-not-ready.json", "not_ready", 5},
		{"error-folder-not-found.json", "folder_not_found", 2},
	} {
		got, failure := sortReply(sortFixture(t, "valid", tt.file), set, nil)
		if failure == nil || failure.Code != tt.code || ExitCode(failure.Code) != tt.exit || got != nil {
			t.Errorf("%s: %v %v", tt.file, got, failure)
			continue
		}
		if failure.Message == "" {
			t.Errorf("%s: no message", tt.file)
		}
		if tt.code != "internal_error" && len(failure.NextSteps) == 0 {
			t.Errorf("%s: no nextSteps", tt.file)
		}
	}
	// Another protocol, including an earlier app's v1 bad_request for a version it does not know.
	for _, line := range []string{
		string(sortFixture(t, "invalid", "v1-bad-request.json")),
		`{"v":8,"ok":true,"requested":true}`,
		`{"v":10,"ok":true,"order":"name","own":true}`,
	} {
		if _, failure := sortReply([]byte(line), set, nil); failure == nil || failure.Code != "app_protocol_mismatch" || ExitCode(failure.Code) != 3 {
			t.Errorf("%s: %v", line, failure)
		}
	}
	// Outside the schema, or a changed order that is not the one asked for.
	for _, line := range []string{
		``, `not json`, `[]`,
		`{"v":9,"ok":true,"order":"name","own":true} {}`,
		`{"v":9,"ok":true,"order":"edited","own":true}`,
	} {
		if _, failure := sortReply([]byte(line), set, nil); failure == nil || failure.Code != "internal_error" {
			t.Errorf("%q: %v", line, failure)
		}
	}
	// v 9.0 is v 9.
	if got, failure := sortReply([]byte(`{"v":9.0,"ok":true,"order":"name","own":false}`), set, nil); failure != nil || got == nil {
		t.Fatal(got, failure)
	}
}

func TestSortReplyInvalidFixtures(t *testing.T) {
	files, err := filepath.Glob(filepath.Join("..", "..", "..", "schema", "fixtures", "app-socket-v9", "response", "invalid", "*.json"))
	if err != nil || len(files) == 0 {
		t.Fatal(err)
	}
	for _, file := range files {
		name := filepath.Base(file)
		if got, failure := sortReply(sortFixture(t, "invalid", name), sortQuery{root: "/r", path: ".doan/ds", order: ""}, nil); failure == nil || got != nil {
			t.Errorf("%s: accepted %v", name, got)
		}
	}
}

// busy and not_ready keep the app's message, since it names what blocks or what Doan is still doing; a message naming
// the token or the runtime file is not passed on.
func TestSortReplyMessages(t *testing.T) {
	target := sortQuery{root: "/Users/me/repo", path: ".doan/ds/inputs", order: "name"}
	_, failure := sortReply([]byte(`{"v":9,"ok":false,"error":{"code":"busy","message":"Finish Doan's first run, then try again."}}`), target, nil)
	if failure == nil || failure.Message != "Finish Doan's first run, then try again." {
		t.Fatal(failure)
	}
	_, failure = sortReply([]byte(`{"v":9,"ok":false,"error":{"code":"busy","message":"  "}}`), target, nil)
	if failure == nil || failure.Code != "busy" || strings.TrimSpace(failure.Message) == "" {
		t.Fatal(failure)
	}
	_, failure = sortReply([]byte(`{"v":9,"ok":false,"error":{"code":"busy","message":"token `+testToken+`"}}`), target, []string{testToken})
	if failure == nil || failure.Code != "busy" || strings.Contains(failure.Message, testToken) {
		t.Fatal(failure)
	}
	_, failure = sortReply([]byte(`{"v":9,"ok":false,"error":{"code":"not_ready","message":"Doan is still starting. Try again shortly."}}`), target, nil)
	if failure == nil || failure.Code != "not_ready" || failure.Message != "Doan is still starting. Try again shortly." {
		t.Fatal(failure)
	}
	_, failure = sortReply([]byte(`{"v":9,"ok":false,"error":{"code":"not_ready","message":" "}}`), target, nil)
	if failure == nil || failure.Code != "not_ready" || strings.TrimSpace(failure.Message) == "" {
		t.Fatal(failure)
	}
	for _, code := range []string{"project_not_open", "folder_not_found"} {
		_, failure := sortReply([]byte(`{"v":9,"ok":false,"error":{"code":"`+code+`","message":"app text"}}`), target, nil)
		if failure == nil || failure.Code != code || strings.Contains(failure.Message, "app text") {
			t.Errorf("%s: %v", code, failure)
		}
	}
	// project_not_open names the whole root (POSTMORTEM 2026-11-19); folder_not_found names the folder.
	_, failure = sortReply([]byte(`{"v":9,"ok":false,"error":{"code":"project_not_open","message":"m"}}`), target, nil)
	if failure.Message != `Doan does not have the folder "/Users/me/repo" open` {
		t.Fatal(failure)
	}
	_, failure = sortReply([]byte(`{"v":9,"ok":false,"error":{"code":"folder_not_found","message":"m"}}`), target, nil)
	if !strings.Contains(failure.Message, ".doan/ds/inputs") {
		t.Fatal(failure)
	}
}

func TestSortFailureSteps(t *testing.T) {
	requireRecoveryOrder(t, sortFailure("app_not_running", "m").NextSteps, [][]string{
		{"Ask the user to open Doan", "`doan sort`"},
		{"If Doan is open, a sandbox may block this shell from its socket", "outside the sandbox", "approval"},
		{"If it still fails", "Applications", "Settings… > About"},
	})
	requireRecoveryOrder(t, sortFailure("project_not_open", "m").NextSteps, [][]string{
		{"path in the message", "Add Projects"},
		{"If they say Doan already has a project with this name", "compare its path", "another checkout or worktree"},
	})
	for code, want := range map[string]string{
		"busy":                  "Tell the user what Doan is waiting for (see the message) and ask them to finish it; run `doan sort` again only when they ask again",
		"not_ready":             "Wait a few seconds and run the same `doan sort` once more; if it still fails, tell the user what the message says and run it again only when they ask again",
		"app_protocol_mismatch": "Ask the user to update Doan and the doan CLI to matching versions",
	} {
		if steps := sortFailure(code, "m").NextSteps; !reflect.DeepEqual(steps, []string{want}) {
			t.Errorf("%s: %q", code, steps)
		}
	}
	// The open guidance tells the agent to run `doan open` again; sort's never does.
	for _, code := range []string{"app_not_running", "project_not_open", "busy", "not_ready", "folder_not_found"} {
		steps := strings.Join(sortFailure(code, "m").NextSteps, "\n")
		if steps == "" || strings.Contains(steps, "doan open") {
			t.Errorf("%s: %q", code, steps)
		}
	}
	if steps := strings.Join(sortFailure("folder_not_found", "m").NextSteps, "\n"); !strings.Contains(steps, "`doan ls`") {
		t.Errorf("folder_not_found: %q", steps)
	}
	if ExitCode("folder_not_found") != 2 || ExitCode("not_ready") != 5 {
		t.Fatal(ExitCode("folder_not_found"), ExitCode("not_ready"))
	}
}

func TestSortText(t *testing.T) {
	for _, tt := range []struct {
		path, asked, order string
		own                bool
		want               string
	}{
		{".doan/ds", "name", "name", true, "Sorted .doan/ds by name in Doan's sidebar"},
		{".doan/ds/inputs", "edited", "edited", false, "Sorted .doan/ds/inputs by last edited in Doan's sidebar"},
		{".doan/ds/inputs", "", "name", true, ".doan/ds/inputs is sorted by name in Doan's sidebar"},
		{".doan/ds/inputs", "", "edited", false, ".doan/ds/inputs is sorted by last edited in Doan's sidebar, following its parent"},
		// A group has no parent: without its own order it shows the default.
		{".doan/ds", "", "edited", false, ".doan/ds is sorted by last edited in Doan's sidebar, the default"},
		{".doan/canvases", "", "name", true, ".doan/canvases is sorted by name in Doan's sidebar"},
	} {
		if got := sortText(tt.path, tt.asked, tt.order, tt.own); got != tt.want {
			t.Errorf("%+v: %q", tt, got)
		}
	}
}
