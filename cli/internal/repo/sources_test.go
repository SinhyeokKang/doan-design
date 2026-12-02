package repo

import (
	"reflect"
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
		{"./.doan/source//css/a.css", VirtualSingle, "", "css/a.css", true},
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
	if err != nil || !reflect.DeepEqual(got, want) {
		t.Fatalf("%+v %v", got, err)
	}
	legacy, err := ParseSourceMappings([]byte(`{"v":1,"remote":"github.com/acme/web","path":"/tmp/web"}`))
	if err != nil || !reflect.DeepEqual(legacy, SourceMappingFile{V: 2, Sources: []SourceMapping{{Remote: "github.com/acme/web", Path: "/tmp/web"}}}) {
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
		`{"v":2,"sources":[{"remote":"github.com/acme/web","path":"/tmp/web"},{"remote":"github.com/acme/web","path":"/tmp/other"}]}`,
		`{"v":2,"sources":[{"remote":"github.com/acme/web","path":"/tmp/web","name":"web"}]}`,
		`{"v":2,"sources":[{"remote":"github.com/acme/web","path":"/tmp/w\u0000eb"}]}`,
	} {
		if _, err := ParseSourceMappings([]byte(data)); err == nil {
			t.Errorf("accepted %s", data)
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
		{"github.com/acme/tokens", "/userdata/clone", "protected"},
		{"github.com/acme/tokens", "/code/web/packages/tokens", "source_overlap"},
		{"github.com/acme/tokens", "/code", "source_overlap"},
		{"github.com/acme/tokens", "/code/mobile", "source_overlap"},
		{"github.com/acme/web", "/code/web", ""},
		{"github.com/acme/web", "/code/web/sub", ""},
		{"github.com/acme/web", "/code/mobile/sub", "source_overlap"},
	} {
		if got := CheckSourceDisjoint("/design", "/userdata", existing, c.remote, c.candidate); got != c.want {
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
