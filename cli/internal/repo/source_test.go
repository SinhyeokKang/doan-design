package repo

import (
	"os"
	"path/filepath"
	"reflect"
	"testing"
)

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
		state, real, err := NewSourceResolver(doan, []*SourceInfo{{State: "mapped", Path: source}}).Resolve(doan, c.p)
		if err != nil || state != c.state || real != c.real {
			t.Fatalf("%s: %s %s %v", c.p, state, real, err)
		}
	}
	config := Config{V: 2, Sources: v2Sources, TokenCSS: ".doan/source/tokens.css", Serve: []string{".doan/source/public", ".doan/source/.env", ".doan/source/escape", "local"}}
	scope, err := NewResolver(source).sourceScope(config, v2Sources[0])
	if err != nil || !reflect.DeepEqual(scope, []string{"public", "tokens.css"}) {
		t.Fatalf("scope %v %v", scope, err)
	}
	alias := filepath.Join(t.TempDir(), "alias")
	if err := os.Symlink(source, alias); err != nil {
		t.Fatal(err)
	}
	state, real, err := NewSourceResolver(doan, []*SourceInfo{{State: "mapped", Path: alias}}).Resolve(doan, ".doan/source/tokens.css")
	if err != nil || state != Inside || real != ".doan/source/tokens.css" {
		t.Fatalf("alias %s %s %v", state, real, err)
	}
}

func TestSourceScopeMetadataParity(t *testing.T) {
	source := t.TempDir()
	put(t, source, ".doan/config.json", "{}")
	put(t, source, ".doan/assets/example.css", "")
	scope, err := NewResolver(source).sourceScope(Config{V: 2, Sources: v2Sources, Serve: []string{SourcePrefix + ".doan/config.json", SourcePrefix + ".doan/assets"}}, v2Sources[0])
	if err != nil || !reflect.DeepEqual(scope, []string{".doan/assets"}) {
		t.Fatalf("source scope %v: %v", scope, err)
	}
}

func TestSourceScopeDotSpelling(t *testing.T) {
	source := t.TempDir()
	put(t, source, "tokens.css", "")
	scope, err := NewResolver(source).sourceScope(Config{V: 2, Sources: v2Sources, TokenCSS: "./.doan/source/tokens.css"}, v2Sources[0])
	if err != nil || !reflect.DeepEqual(scope, []string{"tokens.css"}) {
		t.Fatalf("scope %v: %v", scope, err)
	}
}

func TestSourceResolverDirectoryReads(t *testing.T) {
	root, source := t.TempDir(), t.TempDir()
	put(t, source, "css/a.css", "")
	put(t, source, "css/b.css", "")
	reads := map[string]int{}
	physical := NewResolverWith(source, func(path string) ([]os.DirEntry, error) { reads[path]++; return os.ReadDir(path) })
	scope, err := physical.sourceScope(Config{V: 2, Sources: v2Sources, TokenCSS: SourcePrefix + "css/a.css"}, v2Sources[0])
	if err != nil {
		t.Fatal(err)
	}
	r := NewSourceResolver(root, []*SourceInfo{{State: "mapped", Path: source, Scope: scope, resolver: physical}})
	for _, name := range []string{"a.css", "b.css"} {
		state, _, err := r.Resolve(root, SourcePrefix+"css/"+name)
		if state != Inside || err != nil {
			t.Fatal(state, err)
		}
	}
	put(t, source, "css/late.css", "")
	if state, _, err := r.Resolve(root, SourcePrefix+"css/late.css"); state != Missing || err != nil {
		t.Fatalf("source directory snapshot: %v %v", state, err)
	}
	dir, _ := filepath.EvalSymlinks(filepath.Join(source, "css"))
	if reads[dir] != 1 {
		t.Fatalf("source directory read count %d", reads[dir])
	}
}

func TestSourceScopeDirectoryHasIndependentRoles(t *testing.T) {
	root := t.TempDir()
	put(t, root, "styles/theme.css", "")
	p := SourcePrefix + "styles"
	got, err := NewResolver(root).sourceScope(Config{V: 2, Sources: v2Sources, TokenCSS: p, Serve: []string{p}}, v2Sources[0])
	if err != nil || !reflect.DeepEqual(got, []string{"styles"}) {
		t.Fatal(got, err)
	}
	got, err = NewResolver(root).sourceScope(Config{V: 2, Sources: v2Sources, TokenCSS: p}, v2Sources[0])
	if err != nil || len(got) != 0 {
		t.Fatal(got, err)
	}
}

var v2Sources = []Source{{Remote: "github.com/acme/studio"}}
