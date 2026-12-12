package export

import (
	"encoding/json"
	"os"
	"slices"
	"strings"
	"testing"
	"time"
)

type docExportCase struct {
	Name        string    `json:"name"`
	Markdown    string    `json:"markdown"`
	Images      *[]string `json:"images"`
	Mermaid     *bool     `json:"mermaid"`
	ExternalRaw *[]string `json:"externalRaw"`
}

func docExportCases(t *testing.T) []docExportCase {
	t.Helper()
	b, err := os.ReadFile("../../../schema/fixtures/doc-export/cases.json")
	if err != nil {
		t.Fatal(err)
	}
	var f struct {
		Cases []docExportCase `json:"cases"`
	}
	if err := json.Unmarshal(b, &f); err != nil {
		t.Fatal(err)
	}
	if len(f.Cases) == 0 {
		t.Fatal("no cases")
	}
	return f.Cases
}

// The renderer's side of the same file is app/scripts/docViewerBundle.test.mjs.
func TestDocMarkdownReadsMatchTheSharedFixture(t *testing.T) {
	for _, c := range docExportCases(t) {
		if c.Images != nil {
			got := docImageRefs(c.Markdown)
			if got == nil {
				got = []string{}
			}
			if !slices.Equal(got, *c.Images) {
				t.Errorf("%s: images = %q, want %q", c.Name, got, *c.Images)
			}
		}
		if c.Mermaid != nil {
			if got := docHasMermaid(c.Markdown); got != *c.Mermaid {
				t.Errorf("%s: mermaid = %v, want %v", c.Name, got, *c.Mermaid)
			}
		}
		if c.ExternalRaw != nil {
			got := docExternalRefs(c.Markdown)
			if got == nil {
				got = []string{}
			}
			if !slices.Equal(got, *c.ExternalRaw) {
				t.Errorf("%s: externalRaw = %q, want %q", c.Name, got, *c.ExternalRaw)
			}
		}
	}
}

// Crafted input stays linear (POSTMORTEM 2026-11-30): unclosed labels, backtick runs and URL runs.
func TestDocMarkdownReadsAreLinear(t *testing.T) {
	for name, input := range map[string]string{
		"labels":    strings.Repeat("![", 200_000),
		"backticks": strings.Repeat("`a``", 100_000),
		"urls":      strings.Repeat("http://a(", 100_000),
		"fences":    strings.Repeat("```\n", 100_000),
	} {
		start := time.Now()
		docImageRefs(input)
		docExternalRefs(input)
		docHasMermaid(input)
		if d := time.Since(start); d > 2*time.Second {
			t.Errorf("%s took %v", name, d)
		}
	}
}
