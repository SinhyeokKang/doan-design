package repo

import (
	"os"
	"path/filepath"
	"reflect"
	"testing"
)

func TestSourceMappingRoundTripAndRefusals(t *testing.T) {
	mapping := SourceMapping{V: 1, Remote: "github.com/acme/studio", Path: "/tmp/source"}
	data, err := formatSourceMapping(mapping)
	if err != nil {
		t.Fatal(err)
	}
	got, err := parseSourceMapping(data)
	if err != nil || got != mapping {
		t.Fatalf("%+v %v", got, err)
	}
	for _, data := range []string{`broken`, `{"v":2,"remote":"github.com/acme/studio","path":"/tmp/source"}`, `{"v":1,"remote":"github.com/acme/studio","path":"source"}`, `{"v":1,"remote":"https://github.com/acme/studio","path":"/tmp/source"}`, `{"v":1,"remote":"github.com/acme/studio","path":"/tmp/source","extra":true}`, `{"v":1,"remote":"github.com/acme/studio","path":"/tmp/source"} {}`} {
		if _, err := parseSourceMapping([]byte(data)); err == nil {
			t.Fatalf("accepted %s", data)
		}
	}
}

func TestSourceStates(t *testing.T) {
	config := Config{V: 2, Sources: []Source{{Remote: "github.com/acme/studio"}}}
	mapping := SourceMapping{V: 1, Remote: "github.com/acme/studio", Path: "/tmp/source"}
	facts := SourceFolderFacts{Exists: true, GitTop: true, Remotes: []string{"github.com/other/repo", "github.com/acme/studio"}}
	if got := sourceState(config, nil, facts); got != "not_mapped" {
		t.Fatal(got)
	}
	if got := sourceState(config, &mapping, facts); got != "mapped" {
		t.Fatal(got)
	}
	facts.Exists = false
	if got := sourceState(config, &mapping, facts); got != "missing" {
		t.Fatal(got)
	}
	facts.Exists = true
	facts.Remotes = []string{"github.com/other/repo"}
	if got := sourceState(config, &mapping, facts); got != "mismatch" {
		t.Fatal(got)
	}
	mapping.Remote = "github.com/another/repo"
	if got := sourceState(config, &mapping, facts); got != "not_mapped" {
		t.Fatal(got)
	}
}

func TestSourceFolderRefusal(t *testing.T) {
	facts := SourceFolderFacts{Exists: true, GitTop: true, UserData: "/private/userdata"}
	for _, c := range []struct{ root, folder, want string }{
		{"/tmp/design", "/tmp/source", ""}, {"/tmp/design", "/tmp/design", "overlap"},
		{"/tmp/design", "/tmp/design/src", "overlap"}, {"/tmp/design", "/tmp", "overlap"},
		{"/tmp/design", "/private/userdata/source", "protected"},
	} {
		if got := sourceFolderRefusal(c.root, c.folder, facts); got != c.want {
			t.Fatalf("%+v: %s", c, got)
		}
	}
	facts.GitTop = false
	if got := sourceFolderRefusal("/tmp/design", "/tmp/source", facts); got != "not_repository" {
		t.Fatal(got)
	}
}

func TestSourceVirtualPathsAndScope(t *testing.T) {
	doan, source := t.TempDir(), t.TempDir()
	put(t, source, "tokens.css", ":root { --x: red; }")
	put(t, source, "public/a.css", "a {}")
	put(t, source, ".env", "synthetic")
	put(t, source, ".git/config", "synthetic")
	if err := os.Symlink(doan, filepath.Join(source, "escape")); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(".env", filepath.Join(source, "linked-env")); err != nil {
		t.Fatal(err)
	}
	for _, c := range []struct {
		p     string
		state State
		real  string
	}{
		{".doan/source/tokens.css", Inside, ".doan/source/tokens.css"},
		{".doan/source/absent.css", Missing, ""}, {".doan/source/../outside", Outside, ""},
		{".doan/source/escape", Outside, ""}, {".doan/source/.env", Outside, ""},
		{".doan/source/.git/config", Outside, ""}, {".doan/source/linked-env", Outside, ""},
	} {
		state, real, err := resolveSourcePath(doan, source, c.p)
		if err != nil || state != c.state || real != c.real {
			t.Fatalf("%s: %s %s %v", c.p, state, real, err)
		}
	}
	config := Config{V: 2, TokenCSS: ".doan/source/tokens.css", Serve: []string{".doan/source/public", ".doan/source/.env", ".doan/source/escape", "local"}}
	scope, err := sourceScope(config, source)
	if err != nil || !reflect.DeepEqual(scope, []string{"public", "tokens.css"}) {
		t.Fatalf("scope %v %v", scope, err)
	}
	alias := filepath.Join(t.TempDir(), "alias")
	if err := os.Symlink(source, alias); err != nil {
		t.Fatal(err)
	}
	state, real, err := resolveSourcePath(doan, alias, ".doan/source/tokens.css")
	if err != nil || state != Inside || real != ".doan/source/tokens.css" {
		t.Fatalf("alias %s %s %v", state, real, err)
	}
}
