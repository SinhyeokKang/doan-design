package cli

import (
	"encoding/json"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"

	"github.com/SinhyeokKang/doan-design/cli/internal/repo"
)

type docRefExpect struct {
	Path     *string `json:"path"`
	Problem  string  `json:"problem"`
	Fragment *string `json:"fragment"`
	Anchor   *string `json:"anchor"`
	External *string `json:"external"`
	Refused  bool    `json:"refused"`
}

type docRefCases struct {
	MaxBytes int `json:"maxBytes"`
	Tree     struct {
		Config   map[string]any    `json:"config"`
		Files    []string          `json:"files"`
		Dirs     []string          `json:"dirs"`
		Symlinks map[string]string `json:"symlinks"`
		Source   struct {
			Files []string `json:"files"`
			Scope []string `json:"scope"`
		} `json:"source"`
	} `json:"tree"`
	Meta []struct {
		Name                string        `json:"name"`
		Canvas              string        `json:"canvas"`
		Content             *string       `json:"content"`
		Expect              docRefExpect  `json:"expect"`
		ExpectWindows       *docRefExpect `json:"expectWindows"`
		ExpectCaseSensitive *docRefExpect `json:"expectCaseSensitive"`
	} `json:"meta"`
	Href []struct {
		Name   string       `json:"name"`
		Doc    string       `json:"doc"`
		Href   *string      `json:"href"`
		Expect docRefExpect `json:"expect"`
	} `json:"href"`
}

func readDocRefCases(t *testing.T) docRefCases {
	t.Helper()
	data, err := os.ReadFile(filepath.Join("..", "..", "..", "schema", "fixtures", "doc-ref", "cases.json"))
	if err != nil {
		t.Fatal(err)
	}
	var cases docRefCases
	if err := json.Unmarshal(data, &cases); err != nil {
		t.Fatal(err)
	}
	return cases
}

// The TS reader shares this file, so a malformed case must fail here rather than pass vacuously there.
func TestDocRefCasesAreWellFormed(t *testing.T) {
	cases := readDocRefCases(t)
	if cases.MaxBytes <= 0 {
		t.Fatalf("maxBytes = %d", cases.MaxBytes)
	}
	if len(cases.Meta) == 0 || len(cases.Href) == 0 {
		t.Fatal("no cases")
	}
	problems := map[string]bool{"": true, "missing": true, "not_served": true, "not_markdown": true, "unreadable": true}
	names := map[string]bool{}
	metaExpect := func(name string, e *docRefExpect) {
		if e == nil {
			return
		}
		if e.Path == nil || !problems[e.Problem] || e.Fragment != nil || e.Anchor != nil || e.External != nil || e.Refused {
			t.Errorf("meta %q: expect needs a path and at most a known problem: %+v", name, *e)
		}
	}
	for _, c := range cases.Meta {
		if names["meta "+c.Name] {
			t.Errorf("duplicate meta case %q", c.Name)
		}
		names["meta "+c.Name] = true
		if c.Canvas == "" || c.Content == nil {
			t.Errorf("meta %q: needs canvas and content", c.Name)
		}
		metaExpect(c.Name, &c.Expect)
		metaExpect(c.Name, c.ExpectWindows)
		metaExpect(c.Name, c.ExpectCaseSensitive)
	}
	for _, c := range cases.Href {
		if names["href "+c.Name] {
			t.Errorf("duplicate href case %q", c.Name)
		}
		names["href "+c.Name] = true
		if c.Doc == "" || c.Href == nil {
			t.Errorf("href %q: needs doc and href", c.Name)
		}
		e := c.Expect
		kinds := 0
		for _, set := range []bool{e.Path != nil, e.Anchor != nil, e.External != nil, e.Refused} {
			if set {
				kinds++
			}
		}
		if kinds != 1 || e.Problem != "" || (e.Fragment != nil && e.Path == nil) {
			t.Errorf("href %q: expect needs exactly one of path, anchor, external, refused: %+v", c.Name, e)
		}
	}
}

// docRefRepo builds the shared tree and returns the reader the CLI would use for it; symlinked reports whether the
// volume took the tree's symlinks.
func docRefRepo(t *testing.T, cases docRefCases) (string, *docReader, bool) {
	t.Helper()
	root := t.TempDir()
	config, err := json.Marshal(cases.Tree.Config)
	if err != nil {
		t.Fatal(err)
	}
	putFile(t, root, ".doan/config.json", string(config))
	for _, f := range cases.Tree.Files {
		putFile(t, root, f, "# "+f+"\n")
	}
	for _, d := range cases.Tree.Dirs {
		if err := os.MkdirAll(filepath.Join(root, filepath.FromSlash(d)), 0755); err != nil {
			t.Fatal(err)
		}
	}
	symlinked := true
	for link, target := range cases.Tree.Symlinks {
		if err := os.Symlink(filepath.FromSlash(target), filepath.Join(root, filepath.FromSlash(link))); err != nil {
			symlinked = false
		}
	}
	source := t.TempDir()
	for _, f := range cases.Tree.Source.Files {
		putFile(t, source, f, "# "+f+"\n")
	}
	parsed, code := repo.ParseConfig(config)
	if code != "" {
		t.Fatal(code)
	}
	resolver := repo.NewSourceResolver(root, []*repo.SourceInfo{{Remote: "github.com/acme/web", State: "mapped", Path: source, Scope: cases.Tree.Source.Scope}})
	scope, err := repo.Scope(root, parsed)
	if err != nil {
		t.Fatal(err)
	}
	scope = append(scope, resolver.SourceScope()...)
	return root, newDocReader(root, resolver, func(p string) bool { return repo.Served(p, scope) }), symlinked
}

func TestResolveDocFollowsSharedCases(t *testing.T) {
	cases := readDocRefCases(t)
	root, reader, symlinked := docRefRepo(t, cases)
	_, err := os.Stat(filepath.Join(root, ".doan", "canvases", "app", "HOME.SPEC.MD"))
	caseSensitive := err != nil
	for _, c := range cases.Meta {
		t.Run(c.Name, func(t *testing.T) {
			if !symlinked && strings.Contains(c.Name, "symlink") {
				t.Skip("the volume refused symlinks")
			}
			want := c.Expect
			if runtime.GOOS == "windows" && c.ExpectWindows != nil {
				want = *c.ExpectWindows
			}
			if caseSensitive && c.ExpectCaseSensitive != nil {
				want = *c.ExpectCaseSensitive
			}
			got, err := reader.resolve(c.Canvas, *c.Content)
			if err != nil {
				t.Fatal(err)
			}
			if got.Path != *want.Path || got.Problem != want.Problem {
				t.Fatalf("resolve(%q) = path %q problem %q; want path %q problem %q", *c.Content, got.Path, got.Problem, *want.Path, want.Problem)
			}
		})
	}
}

func TestDocMaxBytesIsTheSharedLimit(t *testing.T) {
	if cases := readDocRefCases(t); docMaxBytes != cases.MaxBytes {
		t.Fatalf("docMaxBytes = %d, doc-ref cases say %d", docMaxBytes, cases.MaxBytes)
	}
}

func TestResolveDocReadsTheDocument(t *testing.T) {
	root := initialized(t)
	putFile(t, root, ".doan/canvases/limit.md", strings.Repeat("a", docMaxBytes))
	putFile(t, root, ".doan/canvases/over.md", strings.Repeat("a", docMaxBytes+1))
	putFile(t, root, ".doan/canvases/nul.md", "# a\x00b\n")
	putFile(t, root, ".doan/canvases/latin1.md", "caf\xe9\n")
	putFile(t, root, ".doan/canvases/bom.md", "\ufeff# Title\n")
	putFile(t, root, ".doan/canvases/empty.md", "")
	reader := newDocReader(root, repo.NewResolver(root), func(p string) bool { return strings.HasPrefix(p, ".doan/canvases/") })
	for name, want := range map[string]string{"limit.md": "", "over.md": "unreadable", "nul.md": "unreadable", "latin1.md": "unreadable", "bom.md": "", "empty.md": ""} {
		t.Run(name, func(t *testing.T) {
			got, err := reader.resolve(".doan/canvases/a.html", name)
			if err != nil {
				t.Fatal(err)
			}
			if got.Path != ".doan/canvases/"+name || got.Problem != want {
				t.Fatalf("%+v; want problem %q", got, want)
			}
			if want == "unreadable" && got.Reason == "" {
				t.Fatal("an unreadable document gives no reason")
			}
		})
	}
}

func TestDocTitle(t *testing.T) {
	long := strings.Repeat("가", docTitleMax+1)
	for _, c := range []struct {
		name  string
		title *string
		path  string
		want  string
	}{
		{"title", ptrTo("States and copy"), ".doan/canvases/a.states.md", "States and copy"},
		{"no title uses the file name", nil, ".doan/canvases/a.states.md", "a.states.md"},
		{"empty title uses the file name", ptrTo(""), ".doan/canvases/a.md", "a.md"},
		{"whitespace runs read as one space", ptrTo("  Spec \n\t summary  "), "x.md", "Spec summary"},
		{"control characters are dropped", ptrTo("a\x00b\x7fc\u0085d"), "x.md", "abcd"},
		{"bidi overrides are dropped", ptrTo("\u202egnp.exe\u202c"), "x.md", "gnp.exe"},
		{"only control characters uses the file name", ptrTo("\x01\x02"), "x.md", "x.md"},
		{"long title is cut", ptrTo(long), "x.md", strings.Repeat("가", docTitleMax)},
		{"file name is limited too", nil, ".doan/canvases/" + long + ".md", strings.Repeat("가", docTitleMax)},
		{"no path and no title", nil, "", "Untitled document"},
		{"URL as written", nil, "https://example.com/spec.md", "spec.md"},
	} {
		t.Run(c.name, func(t *testing.T) {
			if got := docTitle(c.title, c.path); got != c.want {
				t.Fatalf("docTitle = %q, want %q", got, c.want)
			}
		})
	}
}

func ptrTo(s string) *string { return &s }

// The title and path limits are the app-socket v15 schema's, which the app applies again.
func TestDocLimitsMatchTheSchema(t *testing.T) {
	data, err := os.ReadFile(filepath.Join("..", "..", "..", "schema", "app-socket.v15.schema.json"))
	if err != nil {
		t.Fatal(err)
	}
	var schema struct {
		Defs map[string]struct {
			MaxLength int `json:"maxLength"`
		} `json:"$defs"`
	}
	if err := json.Unmarshal(data, &schema); err != nil {
		t.Fatal(err)
	}
	if got := schema.Defs["docTitle"].MaxLength; got != docTitleMax {
		t.Fatalf("schema docTitle maxLength %d, docTitleMax %d", got, docTitleMax)
	}
}
