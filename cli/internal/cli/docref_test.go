package cli

import (
	"encoding/json"
	"os"
	"path/filepath"
	"testing"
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
