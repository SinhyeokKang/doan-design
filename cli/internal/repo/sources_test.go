package repo

import (
	"os"
	"path/filepath"
	"reflect"
	"strconv"
	"strings"
	"testing"
)

func TestParseVirtualSourcePath(t *testing.T) {
	for _, c := range []struct {
		p         string
		kind      VirtualSourceKind
		name, rel string
		ok        bool
	}{
		{".doan/source/tokens.css", VirtualSingle, "", "tokens.css", true},
		{"./.doan/source/css/a.css", VirtualSingle, "", "css/a.css", true},
		{"./.doan/source//css/a.css", VirtualSingle, "", "", false},
		{".doan/sources/web//tokens.css", VirtualNamed, "", "", false},
		{".doan/sources//web/tokens.css", VirtualNamed, "", "", false},
		{".doan//sources/web/tokens.css", VirtualNamed, "", "", false},
		{".doan/source", VirtualSingle, "", "", true},
		{".doan/source/", VirtualSingle, "", "", true},
		{".doan/source/../outside.css", VirtualSingle, "", "", false},
		{".doan/source/a/../b.css", VirtualSingle, "", "", false},
		{".doan/sources/web/tokens.css", VirtualNamed, "web", "tokens.css", true},
		{".doan/sources/design-tokens/css/a.css", VirtualNamed, "design-tokens", "css/a.css", true},
		{".doan/sources/web", VirtualNamed, "web", "", true},
		{".doan/sources/web/", VirtualNamed, "web", "", true},
		{".doan/sources", VirtualNamed, "", "", false},
		{".doan/sources/", VirtualNamed, "", "", false},
		{".doan/sources/Web/a.css", VirtualNamed, "", "", false},
		{".doan/sources/../source/a.css", VirtualNamed, "", "", false},
		{".doan/sources/web/../mobile/a.css", VirtualNamed, "", "", false},
		{".doan/sources/./web/a.css", VirtualNamed, "web", "a.css", true},
		{".doan/canvases/home.html", VirtualNone, "", "", false},
		{".doan/sourcesx/web/a.css", VirtualNone, "", "", false},
		{".doan/source-old/a.css", VirtualNone, "", "", false},
		{"styles/.doan/source/a.css", VirtualNone, "", "", false},
		{"/abs/.doan/source/a.css", VirtualNone, "", "", false},
	} {
		kind, name, rel, ok := ParseVirtualSourcePath(c.p)
		if kind != c.kind || name != c.name || rel != c.rel || ok != c.ok {
			t.Errorf("%q: got %v %q %q %v", c.p, kind, name, rel, ok)
		}
	}
}

func TestSourcePrefixes(t *testing.T) {
	if got := (Source{Remote: "github.com/acme/web"}).Prefix(); got != ".doan/source/" {
		t.Fatal(got)
	}
	if got := (Source{Name: "web", Remote: "github.com/acme/web"}).Prefix(); got != ".doan/sources/web/" {
		t.Fatal(got)
	}
}

func TestValidateSourceName(t *testing.T) {
	for _, name := range []string{"web", "design-tokens", "web.app_2", "0", strings.Repeat("a", 64)} {
		if !ValidateSourceName(name) {
			t.Errorf("refused %q", name)
		}
	}
	for _, name := range []string{"", ".", "..", "-web", ".web", "_web", "Web", "acme/web", "web\n", "we b", strings.Repeat("a", 65), "웹"} {
		if ValidateSourceName(name) {
			t.Errorf("accepted %q", name)
		}
	}
}

func TestDefaultSourceName(t *testing.T) {
	for _, c := range []struct {
		remote   string
		existing []string
		want     string
	}{
		{"github.com/acme/web", nil, "web"},
		{"github.com/acme/web", []string{"web"}, "web-2"},
		{"github.com/other/web", []string{"web", "web-2"}, "web-3"},
		{"github.com/acme/design.tokens_v2", nil, "design.tokens_v2"},
		{"github.com/acme/.github", nil, "github"},
		{"github.com/acme/...", nil, "source"},
		{"github.com/acme/" + strings.Repeat("r", 100), nil, strings.Repeat("r", 64)},
		{"github.com/acme/" + strings.Repeat("r", 100), []string{strings.Repeat("r", 64)}, strings.Repeat("r", 62) + "-2"},
	} {
		got := DefaultSourceName(c.remote, c.existing)
		if got != c.want || !ValidateSourceName(got) {
			t.Errorf("%s %v: %q", c.remote, c.existing, got)
		}
	}
}

func TestParseConfigVersionThree(t *testing.T) {
	config, code := ParseConfig([]byte(`{"v":3,"sources":[{"name":"web","remote":"github.com/acme/web"},{"name":"mobile","remote":"github.com/acme/mobile"}],"tokenCss":".doan/sources/web/tokens.css"}`))
	want := []Source{{Name: "web", Remote: "github.com/acme/web"}, {Name: "mobile", Remote: "github.com/acme/mobile"}}
	if code != "" || config.V != 3 || !reflect.DeepEqual(config.Sources, want) {
		t.Fatalf("%+v %s", config, code)
	}
	for _, body := range []string{
		`{"v":3,"sources":[{"name":"web","remote":"github.com/acme/web"},{"name":"web","remote":"github.com/acme/mobile"}]}`,
		`{"v":3,"sources":[{"name":"web","remote":"github.com/acme/web"},{"name":"site","remote":"github.com/acme/web"}]}`,
		`{"v":3,"sources":[]}`,
	} {
		if _, code := ParseConfig([]byte(body)); code != "invalid_config" {
			t.Errorf("%s: %q", body, code)
		}
	}
	if _, code := ParseConfig([]byte(`{"v":4}`)); code != "unsupported_version" {
		t.Fatal(code)
	}
}

func TestSourceMappingFileRoundTrip(t *testing.T) {
	file := SourceMappingFile{V: 2, Sources: []SourceMapping{{Remote: "github.com/acme/web", Path: "/tmp/web"}, {Remote: "github.com/acme/mobile", Path: "/tmp/mobile"}}}
	data, err := FormatSourceMappings(file)
	if err != nil {
		t.Fatal(err)
	}
	if !strings.HasPrefix(string(data), "{\n  \"v\": 2,") || !strings.HasSuffix(string(data), "}\n") {
		t.Fatalf("format %s", data)
	}
	got, err := ParseSourceMappings(data)
	want := SourceMappingFile{V: 2, Sources: []SourceMapping{{Remote: "github.com/acme/mobile", Path: "/tmp/mobile"}, {Remote: "github.com/acme/web", Path: "/tmp/web"}}}
	if err != nil || !reflect.DeepEqual(got.Sources, want.Sources) {
		t.Fatalf("%+v %v", got, err)
	}
	legacy, err := ParseSourceMappings([]byte(`{"v":1,"remote":"github.com/acme/web","path":"/tmp/web"}`))
	if err != nil || legacy.V != 2 || !reflect.DeepEqual(legacy.Sources, []SourceMapping{{Remote: "github.com/acme/web", Path: "/tmp/web"}}) {
		t.Fatalf("legacy %+v %v", legacy, err)
	}
	for _, data := range []string{
		`broken`,
		`{"v":3,"sources":[]}`,
		`{"v":1,"remote":"github.com/acme/web","path":"web"}`,
		`{"v":1,"remote":"https://github.com/acme/web","path":"/tmp/web"}`,
		`{"v":1,"remote":"github.com/acme/web","path":"/tmp/web","extra":true}`,
		`{"v":1,"remote":"github.com/acme/web","path":"/tmp/web"} {}`,
		`{"v":1,"sources":[{"remote":"github.com/acme/web","path":"/tmp/web"}]}`,
		`{"v":2,"remote":"github.com/acme/web","path":"/tmp/web"}`,
	} {
		if _, err := ParseSourceMappings([]byte(data)); err == nil {
			t.Errorf("accepted %s", data)
		}
	}
	// Entries this version cannot use are left out of Sources, not fatal to the others.
	for _, data := range []string{
		`{"v":2,"sources":[{"remote":"github.com/acme/web","path":"/tmp/web"},{"remote":"github.com/acme/web","path":"/tmp/other"}]}`,
		`{"v":2,"sources":[{"remote":"github.com/acme/web","path":"/tmp/web"},{"remote":"github.com/acme/mobile","path":"/tmp/mobile","name":"web"}]}`,
		`{"v":2,"sources":[{"remote":"github.com/acme/web","path":"/tmp/web"},{"remote":"github.com/acme/mobile","path":"/tmp/m\u0000obile"}]}`,
	} {
		file, err := ParseSourceMappings([]byte(data))
		if err != nil || !reflect.DeepEqual(file.Sources, []SourceMapping{{Remote: "github.com/acme/web", Path: "/tmp/web"}}) {
			t.Errorf("%s: %+v %v", data, file.Sources, err)
		}
	}
}

func TestSourceMappingUpsertKeepsOtherRemotes(t *testing.T) {
	file := SourceMappingFile{V: 2, Sources: []SourceMapping{{Remote: "github.com/acme/web", Path: "/tmp/web"}, {Remote: "github.com/acme/gone", Path: "/tmp/gone"}}}
	next := file.Upsert(SourceMapping{Remote: "github.com/acme/web", Path: "/tmp/web-2"})
	next = next.Upsert(SourceMapping{Remote: "github.com/acme/mobile", Path: "/tmp/mobile"})
	want := []SourceMapping{{Remote: "github.com/acme/gone", Path: "/tmp/gone"}, {Remote: "github.com/acme/mobile", Path: "/tmp/mobile"}, {Remote: "github.com/acme/web", Path: "/tmp/web-2"}}
	if !reflect.DeepEqual(next.Sources, want) || next.V != 2 {
		t.Fatalf("%+v", next)
	}
	if file.Sources[0].Path != "/tmp/web" {
		t.Fatal("upsert changed its receiver")
	}
	if m, ok := next.Lookup("github.com/acme/mobile"); !ok || m.Path != "/tmp/mobile" {
		t.Fatal(m, ok)
	}
	if _, ok := next.Lookup("github.com/acme/absent"); ok {
		t.Fatal("found an absent remote")
	}
}

func TestCheckSourceDisjoint(t *testing.T) {
	existing := map[string]string{"github.com/acme/web": "/code/web", "github.com/acme/mobile": "/code/mobile"}
	for _, c := range []struct{ remote, candidate, want string }{
		{"github.com/acme/tokens", "/code/tokens", ""},
		{"github.com/acme/tokens", "/code/web-tokens", ""},
		{"github.com/acme/tokens", "/design", "overlap"},
		{"github.com/acme/tokens", "/design/vendor/tokens", "overlap"},
		{"github.com/acme/tokens", "/", "overlap"},
		{"github.com/acme/tokens", "/users/me/userdata/clone", "protected"},
		{"github.com/acme/tokens", "/users/me/userdata", "protected"},
		{"github.com/acme/tokens", "/users", "protected"},
		{"github.com/acme/tokens", "/code/web/packages/tokens", "source_overlap"},
		{"github.com/acme/tokens", "/code", "source_overlap"},
		{"github.com/acme/tokens", "/code/mobile", "source_overlap"},
		{"github.com/acme/web", "/code/web", ""},
		{"github.com/acme/web", "/code/web/sub", ""},
		{"github.com/acme/web", "/code/mobile/sub", "source_overlap"},
	} {
		if got := CheckSourceDisjoint("/design", "/users/me/userdata", existing, c.remote, c.candidate); got != c.want {
			t.Errorf("%s %s: %q", c.remote, c.candidate, got)
		}
	}
	if got := CheckSourceDisjoint("/design", "", nil, "github.com/acme/web", "/code/web"); got != "" {
		t.Fatal(got)
	}
}

func TestResolveSourceStates(t *testing.T) {
	web, mobile, tokens := "github.com/acme/web", "github.com/acme/mobile", "github.com/acme/tokens"
	config := Config{V: 3, Sources: []Source{{Name: "web", Remote: web}, {Name: "mobile", Remote: mobile}, {Name: "tokens", Remote: tokens}}}
	ok := func(remotes ...string) SourceFolderFacts {
		return SourceFolderFacts{Exists: true, GitTop: true, Remotes: remotes, UserData: "/userdata"}
	}
	mappings := SourceMappingFile{V: 2, Sources: []SourceMapping{{Remote: web, Path: "/code/web"}, {Remote: mobile, Path: "/code/mobile"}}}
	facts := map[string]SourceFolderFacts{"/code/web": ok(web), "/code/mobile": ok(mobile)}
	got := ResolveSourceStates("/design", config, mappings, facts)
	want := []SourceState{
		{Name: "web", Remote: web, State: "mapped", Path: "/code/web"},
		{Name: "mobile", Remote: mobile, State: "mapped", Path: "/code/mobile"},
		{Name: "tokens", Remote: tokens, State: "not_mapped"},
	}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("mixed %+v", got)
	}

	facts["/code/mobile"] = ok("github.com/acme/other")
	delete(facts, "/code/web")
	got = ResolveSourceStates("/design", config, mappings, facts)
	if got[0].State != "missing" || got[0].Path != "/code/web" || got[1].State != "mismatch" || got[1].Path != "/code/mobile" {
		t.Fatalf("missing and mismatch %+v", got)
	}

	uncertain := ok()
	uncertain.Uncertain = true
	facts = map[string]SourceFolderFacts{"/code/web": uncertain, "/code/mobile": ok(mobile)}
	got = ResolveSourceStates("/design", config, mappings, facts)
	if got[0].State != "not_mapped" || got[1].State != "mapped" {
		t.Fatalf("uncertain %+v", got)
	}

	nested := SourceMappingFile{V: 2, Sources: []SourceMapping{{Remote: web, Path: "/code/web"}, {Remote: mobile, Path: "/code/web/apps/mobile"}, {Remote: tokens, Path: "/code/tokens"}}}
	facts = map[string]SourceFolderFacts{"/code/web": ok(web), "/code/web/apps/mobile": ok(mobile), "/code/tokens": ok(tokens)}
	got = ResolveSourceStates("/design", config, nested, facts)
	for i, state := range []string{"not_mapped", "not_mapped", "mapped"} {
		if got[i].State != state {
			t.Fatalf("overlap %d %+v", i, got)
		}
	}
	if got[0].Path != "" || got[1].Path != "" {
		t.Fatalf("overlapping paths kept %+v", got)
	}

	inside := SourceMappingFile{V: 2, Sources: []SourceMapping{{Remote: web, Path: "/design/web"}, {Remote: mobile, Path: "/userdata/mobile"}}}
	facts = map[string]SourceFolderFacts{"/design/web": ok(web), "/userdata/mobile": ok(mobile)}
	got = ResolveSourceStates("/design", config, inside, facts)
	if got[0].State != "not_mapped" || got[0].Path != "" || got[1].State != "not_mapped" || got[1].Path != "" {
		t.Fatalf("protected %+v", got)
	}

	single := Config{V: 2, Sources: []Source{{Remote: web}}}
	shared := SourceMappingFile{V: 2, Sources: []SourceMapping{{Remote: web, Path: "/code/web"}, {Remote: mobile, Path: "/code/web"}}}
	got = ResolveSourceStates("/design", single, shared, map[string]SourceFolderFacts{"/code/web": ok(web, mobile)})
	if !reflect.DeepEqual(got, []SourceState{{Remote: web, State: "mapped", Path: "/code/web"}}) {
		t.Fatalf("unconfigured mapping counted %+v", got)
	}
	if got := ResolveSourceStates("/design", Config{V: 1}, shared, nil); len(got) != 0 {
		t.Fatalf("no sources %+v", got)
	}
}

func TestAddSourceVersionRules(t *testing.T) {
	web, mobile := "github.com/acme/web", "github.com/acme/mobile"
	first, promoted, err := AddSource(Config{V: 1, Serve: []string{}}, web, "")
	if err != nil || promoted != "" || first.V != 2 || !reflect.DeepEqual(first.Sources, []Source{{Remote: web}}) {
		t.Fatalf("first %+v %q %v", first, promoted, err)
	}
	named, _, err := AddSource(Config{V: 1}, web, "site")
	if err != nil || named.V != 3 || !reflect.DeepEqual(named.Sources, []Source{{Name: "site", Remote: web}}) {
		t.Fatalf("named %+v %v", named, err)
	}
	first.TokenCSS = ".doan/source/tokens.css"
	first.Serve = []string{".doan/source/public", ".doan/assets", "./.doan/source/a.css"}
	second, promoted, err := AddSource(first, mobile, "")
	want := Config{V: 3, TokenCSS: ".doan/sources/web/tokens.css", Serve: []string{".doan/sources/web/public", ".doan/assets", ".doan/sources/web/a.css"}, Sources: []Source{{Name: "web", Remote: web}, {Name: "mobile", Remote: mobile}}}
	if err != nil || promoted != "web" || !reflect.DeepEqual(second, want) {
		t.Fatalf("promoted %+v %q %v", second, promoted, err)
	}
	if first.Serve[0] != ".doan/source/public" || first.Sources[0].Name != "" {
		t.Fatal("AddSource changed its input")
	}
	if _, _, err := AddSource(first, mobile, "web"); err != ErrSourceNameTaken {
		t.Fatal(err)
	}
	if _, _, err := AddSource(second, web, ""); err != ErrSourceLinked {
		t.Fatal(err)
	}
	if _, _, err := AddSource(second, "github.com/other/mobile", "mobile"); err != ErrSourceNameTaken {
		t.Fatal(err)
	}
	if _, _, err := AddSource(second, "github.com/other/x", "Bad"); err != ErrSourceName {
		t.Fatal(err)
	}
	third, _, err := AddSource(second, "github.com/other/web", "")
	if err != nil || third.Sources[2].Name != "web-2" {
		t.Fatalf("%+v %v", third, err)
	}
	full := Config{V: 3}
	for i := range MaxSources {
		full.Sources = append(full.Sources, Source{Name: "s" + strconv.Itoa(i), Remote: "github.com/acme/r" + strconv.Itoa(i)})
	}
	if _, _, err := AddSource(full, "github.com/acme/extra", ""); err != ErrTooManySources {
		t.Fatal(err)
	}
}

func TestRemoveSourceVersionRules(t *testing.T) {
	config := Config{V: 3, TokenCSS: ".doan/sources/web/tokens.css", Sources: []Source{{Name: "web", Remote: "github.com/acme/web"}, {Name: "mobile", Remote: "github.com/acme/mobile"}}}
	for _, target := range []string{"web", "acme/web", "Acme/Web", "github.com/acme/web"} {
		next, err := RemoveSource(config, target)
		if err != nil || next.V != 3 || !reflect.DeepEqual(next.Sources, []Source{{Name: "mobile", Remote: "github.com/acme/mobile"}}) || next.TokenCSS != config.TokenCSS {
			t.Fatalf("%s: %+v %v", target, next, err)
		}
	}
	last, err := RemoveSource(Config{V: 3, TokenCSS: ".doan/sources/web/tokens.css", Sources: config.Sources[:1]}, "web")
	if err != nil || last.V != 1 || last.Sources != nil || last.TokenCSS != ".doan/sources/web/tokens.css" {
		t.Fatalf("%+v %v", last, err)
	}
	single, err := RemoveSource(Config{V: 2, Sources: []Source{{Remote: "github.com/acme/web"}}}, "acme/web")
	if err != nil || single.V != 1 {
		t.Fatalf("%+v %v", single, err)
	}
	for _, target := range []string{"tokens", "acme/tokens", ""} {
		if _, err := RemoveSource(config, target); err != ErrSourceNotFound {
			t.Fatalf("%q: %v", target, err)
		}
	}
	if len(config.Sources) != 2 {
		t.Fatal("RemoveSource changed its input")
	}
}

func TestSourceResolverKeepsSourcesApart(t *testing.T) {
	doan, web, mobile := t.TempDir(), t.TempDir(), t.TempDir()
	put(t, web, "tokens.css", "")
	put(t, web, "css/a.css", "")
	put(t, web, ".env", "synthetic")
	put(t, web, ".git/config", "synthetic")
	put(t, web, ".doan/config.json", "{}")
	put(t, mobile, "tokens.css", "")
	sources := []*SourceInfo{{Name: "web", Remote: "github.com/acme/web", State: "mapped", Path: web}, {Name: "mobile", Remote: "github.com/acme/mobile", State: "not_mapped"}}
	r := NewSourceResolver(doan, sources)
	for _, c := range []struct {
		base, p string
		state   State
		real    string
	}{
		{doan, ".doan/sources/web/tokens.css", Inside, ".doan/sources/web/tokens.css"},
		{doan, ".doan/sources/mobile/tokens.css", Unmapped, ".doan/sources/mobile/tokens.css"},
		{doan, ".doan/sources/tokens/tokens.css", Outside, ""},
		{doan, ".doan/sources/web", Outside, ""},
		{doan, ".doan/sources", Outside, ""},
		{doan, ".doan/sources/Web/tokens.css", Outside, ""},
		{doan, ".doan/sources/web/../mobile/tokens.css", Outside, ""},
		{doan, ".doan/source/tokens.css", Missing, ""},
		{doan, ".doan/sources/web/.env", Outside, ""},
		{doan, ".doan/sources/web/.git/config", Outside, ""},
		{doan, ".doan/sources/web/.doan/config.json", Outside, ""},
		{filepath.Join(doan, ".doan/sources/web/css"), "../tokens.css", Inside, ".doan/sources/web/tokens.css"},
		{filepath.Join(doan, ".doan/sources/web/css"), "../../mobile/tokens.css", Outside, ""},
		{filepath.Join(doan, ".doan/sources/web"), "../../canvases/home.html", Outside, ""},
		{filepath.Join(doan, ".doan/canvases"), "../sources/web/tokens.css", Inside, ".doan/sources/web/tokens.css"},
		{filepath.Join(doan, ".doan/canvases"), "../sources/web//tokens.css", Outside, ""},
		{filepath.Join(doan, ".doan/canvases"), "../sources//web/tokens.css", Outside, ""},
		{filepath.Join(doan, ".doan/sources/web/css"), "..//tokens.css", Outside, ""},
	} {
		state, real, err := r.Resolve(c.base, c.p)
		if err != nil || state != c.state || real != c.real {
			t.Errorf("%s from %s: %s %q %v", c.p, c.base, state, real, err)
		}
	}
	// A Doan-folder file whose real path lands in an active source namespace would be read from the source instead.
	put(t, doan, ".doan/sources/web/tokens.css", "local copy")
	if err := os.MkdirAll(filepath.Join(doan, ".doan/assets"), 0755); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink("../sources/web/tokens.css", filepath.Join(doan, ".doan/assets/link.css")); err != nil {
		t.Fatal(err)
	}
	if state, real, err := r.Resolve(doan, ".doan/assets/link.css"); err != nil || state != Outside {
		t.Fatalf("colliding local file: %s %q %v", state, real, err)
	}
	if state, _, err := NewResolver(doan).Resolve(doan, ".doan/assets/link.css"); err != nil || state != Inside {
		t.Fatalf("without sources: %s %v", state, err)
	}
	// URLs from canvases and stylesheets keep a trailing empty segment, which the server refuses.
	canvases := filepath.Join(doan, ".doan/canvases")
	for _, c := range []struct {
		p     string
		state State
	}{{"../sources/web/tokens.css", Inside}, {"../sources/web/tokens.css/", Outside}, {"../sources/web/tokens.css//", Outside}, {"../sources/mobile/tokens.css/", Outside}, {"../assets/", Inside}} {
		if state, _, err := r.ResolveURL(canvases, c.p); err != nil || state != c.state {
			t.Errorf("url %s: %s %v", c.p, state, err)
		}
	}
	if state, _, err := r.Resolve(doan, ".doan/sources/web/css/"); err != nil || state != Inside {
		t.Fatalf("a directory-style config path: %s %v", state, err)
	}
	if root, rel := r.FileLocation(".doan/sources/web/css/a.css"); root != web || rel != "css/a.css" {
		t.Fatal(root, rel)
	}
	if root, _ := r.FileLocation(".doan/sources/mobile/tokens.css"); root != doan {
		t.Fatal(root)
	}
}

func TestSourceMappingKeepsUnreadableEntries(t *testing.T) {
	data := `{"v":2,"sources":[{"remote":"github.com/acme/web","path":"/tmp/web"},{"remote":"gitlab.com/acme/x","path":"/tmp/x"},{"remote":"github.com/acme/mobile","path":"relative"},{"remote":"github.com/acme/web","path":"/tmp/dup"}]}`
	file, err := ParseSourceMappings([]byte(data))
	if err != nil || !reflect.DeepEqual(file.Sources, []SourceMapping{{Remote: "github.com/acme/web", Path: "/tmp/web"}}) {
		t.Fatalf("%+v %v", file.Sources, err)
	}
	out, err := FormatSourceMappings(file.Upsert(SourceMapping{Remote: "github.com/acme/tokens", Path: "/tmp/tokens"}))
	if err != nil {
		t.Fatal(err)
	}
	for _, kept := range []string{"gitlab.com/acme/x", `"relative"`, "/tmp/dup", "/tmp/tokens", "/tmp/web"} {
		if !strings.Contains(string(out), kept) {
			t.Errorf("write dropped %s: %s", kept, out)
		}
	}
	again, err := ParseSourceMappings(out)
	if err != nil || len(again.Sources) != 2 {
		t.Fatalf("%+v %v", again, err)
	}
}
