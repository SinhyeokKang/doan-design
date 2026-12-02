package designskill

import (
	"encoding/json"
	"os"
	"path/filepath"
	"reflect"
	"regexp"
	"strings"
	"testing"
	"testing/fstest"

	"github.com/SinhyeokKang/doan-design/cli/internal/formats"
)

const upstream = `{"repository": "https://github.com/pbakaus/impeccable", "commit": "d34c87e1a00989ae8dbdd7f6b30b70f23319e860", "path": "skill/reference/clarify.md"}`

func entry(id string) string {
	return `{"id": "` + id + `", "title": "T", "description": "D", "scope": "S", "sources": [` + upstream + `]}`
}

func body(id, text string) string {
	return "# " + id + "\n\n" + text + "\n\nSource: pbakaus/impeccable d34c87e1a00989ae8dbdd7f6b30b70f23319e860 `skill/reference/clarify.md`, modified by Doan.\n\n[doan:design-skill] end of preset " + id + "\n"
}

// validFS is a minimal catalog that passes; each failure case breaks exactly one rule.
func validFS() fstest.MapFS {
	return fstest.MapFS{
		"catalog.json":                           {Data: []byte(`{"presets": [` + entry("clarify") + `, ` + entry("bolder-copy") + `]}`)},
		"presets/clarify.md":                     {Data: []byte(body("clarify", "Rewrite labels."))},
		"presets/bolder-copy.md":                 {Data: []byte(body("bolder-copy", "See [the spec](https://example.com/spec), [below](#verify) and [the docs][docs].\n\n[docs]: https://example.com/docs\n[top]: <#top>"))},
		"notices/LICENSE":                        {Data: []byte("Apache License\n")},
		"notices/NOTICE.md":                      {Data: []byte("# Third-Party Notices\n")},
		"notices/platform-design-skills-LICENSE": {Data: []byte("MIT License\n")},
		"notices/MODIFICATIONS.md":               {Data: []byte("# Doan modifications\n")},
	}
}

func TestParseAcceptsValidCatalog(t *testing.T) {
	c, err := parse(validFS())
	if err != nil {
		t.Fatal(err)
	}
	var ids []string
	for _, p := range c.Presets() {
		ids = append(ids, p.ID)
	}
	if !reflect.DeepEqual(ids, []string{"clarify", "bolder-copy"}) {
		t.Fatalf("catalog order not kept: %v", ids)
	}
	got, ok := c.Body("clarify", "1.2.3")
	if !ok || !strings.HasSuffix(got, "\n[doan:design-skill] end of preset clarify v1.2.3\n") || strings.Count(got, "[doan:design-skill]") != 1 {
		t.Fatalf("body marker: %q", got)
	}
	if got != strings.TrimSuffix(body("clarify", "Rewrite labels."), "\n")+" v1.2.3\n" {
		t.Fatalf("body changed beyond the marker version: %q", got)
	}
}

func TestParseRejectsBrokenCatalogs(t *testing.T) {
	cases := []struct {
		name, want string
		edit       func(fstest.MapFS)
	}{
		{"duplicate id", `duplicate preset id "clarify"`, func(m fstest.MapFS) {
			m["catalog.json"] = &fstest.MapFile{Data: []byte(`{"presets": [` + entry("clarify") + `, ` + entry("clarify") + `]}`)}
			delete(m, "presets/bolder-copy.md")
		}},
		{"missing markdown", `preset "bolder-copy" has no presets/bolder-copy.md`, func(m fstest.MapFS) { delete(m, "presets/bolder-copy.md") }},
		{"markdown without entry", `presets/extra.md has no catalog entry`, func(m fstest.MapFS) {
			m["presets/extra.md"] = &fstest.MapFile{Data: []byte(body("extra", "x"))}
		}},
		{"non-markdown file", `presets/notes.txt has no catalog entry`, func(m fstest.MapFS) {
			m["presets/notes.txt"] = &fstest.MapFile{Data: []byte("x")}
		}},
		{"no sources", `preset "clarify" has no sources`, func(m fstest.MapFS) {
			m["catalog.json"] = &fstest.MapFile{Data: []byte(`{"presets": [{"id": "clarify", "title": "T", "description": "D", "scope": "S", "sources": []}, ` + entry("bolder-copy") + `]}`)}
		}},
		{"sources field absent", `preset "clarify" has no sources`, func(m fstest.MapFS) {
			m["catalog.json"] = &fstest.MapFile{Data: []byte(`{"presets": [{"id": "clarify", "title": "T", "description": "D", "scope": "S"}, ` + entry("bolder-copy") + `]}`)}
		}},
		{"source without path", `preset "clarify" source 0 needs repository, a 40-character commit and path`, func(m fstest.MapFS) {
			m["catalog.json"] = &fstest.MapFile{Data: []byte(`{"presets": [{"id": "clarify", "title": "T", "description": "D", "scope": "S", "sources": [{"repository": "https://github.com/pbakaus/impeccable", "commit": "d34c87e1a00989ae8dbdd7f6b30b70f23319e860", "path": ""}]}, ` + entry("bolder-copy") + `]}`)}
		}},
		{"short commit", `preset "clarify" source 0 needs repository, a 40-character commit and path`, func(m fstest.MapFS) {
			m["catalog.json"] = &fstest.MapFile{Data: []byte(`{"presets": [{"id": "clarify", "title": "T", "description": "D", "scope": "S", "sources": [{"repository": "https://github.com/pbakaus/impeccable", "commit": "d34c87e", "path": "skill/reference/clarify.md"}]}, ` + entry("bolder-copy") + `]}`)}
		}},
		{"body omits a source path", `presets/clarify.md does not name source skill/reference/clarify.md`, func(m fstest.MapFS) {
			m["presets/clarify.md"] = &fstest.MapFile{Data: []byte("# clarify\n\nSource: d34c87e1a00989ae8dbdd7f6b30b70f23319e860, modified by Doan.\n\n[doan:design-skill] end of preset clarify\n")}
		}},
		{"body omits the commit", `presets/clarify.md does not name source commit d34c87e1a00989ae8dbdd7f6b30b70f23319e860`, func(m fstest.MapFS) {
			m["presets/clarify.md"] = &fstest.MapFile{Data: []byte("# clarify\n\nSource: `skill/reference/clarify.md`, modified by Doan.\n\n[doan:design-skill] end of preset clarify\n")}
		}},
		{"empty title", `preset "clarify" needs title, description and scope`, func(m fstest.MapFS) {
			m["catalog.json"] = &fstest.MapFile{Data: []byte(`{"presets": [{"id": "clarify", "title": "", "description": "D", "scope": "S", "sources": [` + upstream + `]}, ` + entry("bolder-copy") + `]}`)}
		}},
		{"unknown field", `catalog.json`, func(m fstest.MapFS) {
			m["catalog.json"] = &fstest.MapFile{Data: []byte(`{"presets": [` + entry("clarify") + `, ` + entry("bolder-copy") + `], "aliases": {"craft": "shape"}}`)}
		}},
		{"empty catalog", `catalog.json lists no presets`, func(m fstest.MapFS) {
			m["catalog.json"] = &fstest.MapFile{Data: []byte(`{"presets": []}`)}
			delete(m, "presets/clarify.md")
			delete(m, "presets/bolder-copy.md")
		}},
		{"missing marker", `presets/clarify.md must end with "[doan:design-skill] end of preset clarify"`, func(m fstest.MapFS) {
			m["presets/clarify.md"] = &fstest.MapFile{Data: []byte(strings.TrimSuffix(body("clarify", "x"), "[doan:design-skill] end of preset clarify\n"))}
		}},
		{"marker for another id", `presets/clarify.md must end with "[doan:design-skill] end of preset clarify"`, func(m fstest.MapFS) {
			m["presets/clarify.md"] = &fstest.MapFile{Data: []byte(strings.Replace(body("clarify", "x"), "end of preset clarify", "end of preset polish", 1))}
		}},
		{"marker not last", `presets/clarify.md must end with "[doan:design-skill] end of preset clarify"`, func(m fstest.MapFS) {
			m["presets/clarify.md"] = &fstest.MapFile{Data: []byte(body("clarify", "x") + "trailing\n")}
		}},
		{"second marker", `presets/clarify.md must contain one marker`, func(m fstest.MapFS) {
			m["presets/clarify.md"] = &fstest.MapFile{Data: []byte(body("clarify", "[doan:design-skill] end of preset clarify\n"))}
		}},
		{"upstream placeholder", `presets/clarify.md keeps upstream placeholder "{{command_prefix}}"`, func(m fstest.MapFS) {
			m["presets/clarify.md"] = &fstest.MapFile{Data: []byte(body("clarify", "Hand off to `{{command_prefix}}impeccable polish`."))}
		}},
		{"skill base dir placeholder", `presets/clarify.md keeps upstream placeholder "<skill-base-dir>"`, func(m fstest.MapFS) {
			m["presets/clarify.md"] = &fstest.MapFile{Data: []byte(body("clarify", "Run `<skill-base-dir>/scripts/x`."))}
		}},
		{"relative markdown link", `presets/clarify.md keeps unresolved relative path "craft-floor.md"`, func(m fstest.MapFS) {
			m["presets/clarify.md"] = &fstest.MapFile{Data: []byte(body("clarify", "Read [craft-floor.md](craft-floor.md) first."))}
		}},
		{"reference-style relative link", `presets/clarify.md keeps unresolved relative path "./craft-floor.md"`, func(m fstest.MapFS) {
			m["presets/clarify.md"] = &fstest.MapFile{Data: []byte(body("clarify", "Read [shared guidance][floor].\n\n[floor]: ./craft-floor.md"))}
		}},
		{"reference-style link in angle brackets", `presets/clarify.md keeps unresolved relative path "craft-floor.md"`, func(m fstest.MapFS) {
			m["presets/clarify.md"] = &fstest.MapFile{Data: []byte(body("clarify", "Read [shared guidance][floor].\n\n  [Floor]: <craft-floor.md> \"Floor\""))}
		}},
		{"reference-style link with destination on the next line", `presets/clarify.md keeps unresolved relative path "craft-floor.md"`, func(m fstest.MapFS) {
			m["presets/clarify.md"] = &fstest.MapFile{Data: []byte(body("clarify", "Read [floor].\n\n[floor]:\n  craft-floor.md"))}
		}},
		{"trailing JSON after catalog", `catalog.json`, func(m fstest.MapFS) {
			m["catalog.json"] = &fstest.MapFile{Data: []byte(`{"presets": [` + entry("clarify") + `, ` + entry("bolder-copy") + `]} {"aliases": {"craft": "clarify"}}`)}
		}},
		{"upstream reference path", `presets/clarify.md keeps unresolved relative path "reference/new-work.md"`, func(m fstest.MapFS) {
			m["presets/clarify.md"] = &fstest.MapFile{Data: []byte(body("clarify", "Follow reference/new-work.md for new surfaces."))}
		}},
		{"missing notice", `notices/platform-design-skills-LICENSE is missing or empty`, func(m fstest.MapFS) { delete(m, "notices/platform-design-skills-LICENSE") }},
		{"empty notice", `notices/LICENSE is missing or empty`, func(m fstest.MapFS) { m["notices/LICENSE"] = &fstest.MapFile{Data: nil} }},
	}
	for _, id := range []string{"", "Clarify", "CLARIFY", "clarify-", "-clarify", "a--b", "clar1fy", "a_b", "clarify.md", "../clarify", "a/b"} {
		id := id
		cases = append(cases, struct {
			name, want string
			edit       func(fstest.MapFS)
		}{"id grammar " + id, `invalid preset id "` + id + `"`, func(m fstest.MapFS) {
			m["catalog.json"] = &fstest.MapFile{Data: []byte(`{"presets": [` + entry("clarify") + `, ` + entry("bolder-copy") + `, ` + entry(id) + `]}`)}
		}})
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			m := validFS()
			tc.edit(m)
			c, err := parse(m)
			if err == nil {
				t.Fatalf("accepted: %v", c.Presets())
			}
			if !strings.Contains(err.Error(), tc.want) {
				t.Fatalf("error %q does not mention %q", err, tc.want)
			}
		})
	}
}

func TestEmbeddedCatalog(t *testing.T) {
	c, err := Load()
	if err != nil {
		t.Fatal(err)
	}
	for _, id := range []string{"context", "clarify"} {
		p, ok := c.Lookup(id)
		if !ok || p.ID != id || len(p.Sources) == 0 {
			t.Fatalf("lookup %s: %v %v", id, p, ok)
		}
		b, ok := c.Body(id, "dev")
		if !ok || !strings.HasSuffix(b, Marker(id, "dev")) {
			t.Fatalf("body %s lacks marker", id)
		}
	}
	// Later presets join the catalog; only these are pinned.
	if p, _ := c.Lookup("context"); p.Sources[0].Path != "skill/reference/init.md" {
		t.Fatalf("context must adapt upstream init first: %v", p.Sources)
	}
	for _, id := range []string{"", "init", "craft", "live", "overdrive", "optimize", "../clarify", "clarify.md", "a/b", "CLARIFY", "presets/clarify"} {
		if _, ok := c.Lookup(id); ok {
			t.Errorf("lookup accepted %q", id)
		}
		if _, ok := c.Body(id, "dev"); ok {
			t.Errorf("body accepted %q", id)
		}
	}
}

func TestPresetsReturnsCopy(t *testing.T) {
	c, err := Load()
	if err != nil {
		t.Fatal(err)
	}
	list := c.Presets()
	list[0].ID = "changed"
	list[0].Sources[0].Path = "changed"
	again := c.Presets()
	if again[0].ID == "changed" || again[0].Sources[0].Path == "changed" {
		t.Fatal("callers can mutate the catalog")
	}
}

func TestNoticesAreEmbedded(t *testing.T) {
	for _, name := range []string{"LICENSE", "NOTICE.md", "platform-design-skills-LICENSE", "MODIFICATIONS.md"} {
		embedded, err := files.ReadFile("notices/" + name)
		if err != nil {
			t.Fatal(err)
		}
		onDisk, err := os.ReadFile(filepath.Join("notices", name))
		if err != nil || string(embedded) != string(onDisk) || len(embedded) == 0 {
			t.Fatalf("notice %s not embedded as written", name)
		}
	}
	license, _ := files.ReadFile("notices/LICENSE")
	notice, _ := files.ReadFile("notices/NOTICE.md")
	mit, _ := files.ReadFile("notices/platform-design-skills-LICENSE")
	if !strings.Contains(string(license), "Apache License") || !strings.Contains(string(license), "Version 2.0, January 2004") {
		t.Error("LICENSE is not Apache-2.0")
	}
	if !strings.Contains(string(notice), "https://github.com/ehmo/platform-design-skills") {
		t.Error("NOTICE.md lost the ehmo attribution")
	}
	if !strings.Contains(string(mit), "MIT License") || !strings.Contains(string(mit), "dc2be825d8b439caea78e9eaa8fb3ac23b0ff3e9") {
		t.Error("platform-design-skills-LICENSE lacks the MIT text or its source commit")
	}
}

func TestMarkerDiffersFromGuideMarker(t *testing.T) {
	m := Marker("clarify", "1.0.0")
	if m != "[doan:design-skill] end of preset clarify v1.0.0\n" {
		t.Fatalf("marker %q", m)
	}
	// The doan skill guide ends with "[doan:skill] end of guide v<version>".
	if strings.Contains(m, "[doan:skill]") || strings.Contains(m, "end of guide") {
		t.Fatal("preset marker can be mistaken for the guide marker")
	}
}

// Shared fixtures (schema/fixtures/cli-envelope/design-skill) are example CLI outputs that the app's TypeScript tests read too.

const fixtureDir = "../../../schema/fixtures/cli-envelope/design-skill"

type fixtureCases struct {
	Version string `json:"version"`
	List    struct {
		File string `json:"file"`
	} `json:"list"`
	Get struct {
		File string `json:"file"`
		ID   string `json:"id"`
	} `json:"get"`
	Rejected []struct {
		File string   `json:"file"`
		IDs  []string `json:"ids"`
	} `json:"rejected"`
	Exit map[string]int `json:"exit"`
}

func readFixture(t *testing.T, name string, into any) {
	t.Helper()
	data, err := os.ReadFile(filepath.Join(fixtureDir, name))
	if err != nil {
		t.Fatal(err)
	}
	if err := json.Unmarshal(data, into); err != nil {
		t.Fatalf("%s: %v", name, err)
	}
}

func envelopeFixture(t *testing.T, name string) map[string]any {
	t.Helper()
	var value map[string]any
	readFixture(t, name, &value)
	if err := formats.ValidateEnvelope(value); err != nil {
		t.Fatalf("%s is not a cli-envelope v1: %v", name, err)
	}
	return value
}

func row(p Preset) map[string]any {
	return map[string]any{"id": p.ID, "title": p.Title, "description": p.Description, "scope": p.Scope, "group": p.Group}
}

func TestFixturesMatchCatalog(t *testing.T) {
	c, err := Load()
	if err != nil {
		t.Fatal(err)
	}
	var cases fixtureCases
	readFixture(t, "cases.json", &cases)

	list := envelopeFixture(t, cases.List.File)["result"].(map[string]any)
	var rows []any
	for _, p := range c.Presets() {
		rows = append(rows, row(p))
	}
	if list["version"] != cases.Version || !reflect.DeepEqual(list["presets"], rows) || len(list) != 2 {
		t.Fatalf("%s differs from the catalog projection (id, title, description, scope, group in catalog order)", cases.List.File)
	}

	get := envelopeFixture(t, cases.Get.File)["result"].(map[string]any)
	p, ok := c.Lookup(cases.Get.ID)
	if !ok {
		t.Fatalf("fixture preset %q is not in the catalog", cases.Get.ID)
	}
	want, _ := c.Body(p.ID, cases.Version)
	var sources []any
	for _, s := range p.Sources {
		sources = append(sources, map[string]any{"repository": s.Repository, "commit": s.Commit, "path": s.Path})
	}
	if len(get) != 4 || get["version"] != cases.Version || !reflect.DeepEqual(get["preset"], row(p)) || !reflect.DeepEqual(get["sources"], sources) {
		t.Fatalf("%s differs from catalog entry %q", cases.Get.File, p.ID)
	}
	if get["body"] != want {
		t.Fatalf("%s body differs from Body(%q, %q); regenerate the fixture after editing the preset", cases.Get.File, p.ID, cases.Version)
	}

	referenced := map[string]bool{"cases.json": true, cases.List.File: true, cases.Get.File: true}
	for _, r := range cases.Rejected {
		referenced[r.File] = true
		failure := envelopeFixture(t, r.File)
		code := failure["error"].(map[string]any)["code"]
		if failure["ok"] != false || code != "usage_error" || cases.Exit["usage_error"] != 2 {
			t.Fatalf("%s must be a usage_error failure exiting 2", r.File)
		}
		if len(r.IDs) == 0 {
			t.Fatalf("%s names no rejected ids", r.File)
		}
		for _, id := range r.IDs {
			if _, ok := c.Lookup(id); ok {
				t.Errorf("%s: catalog accepts %q", r.File, id)
			}
		}
	}
	entries, err := os.ReadDir(fixtureDir)
	if err != nil {
		t.Fatal(err)
	}
	for _, e := range entries {
		if !referenced[e.Name()] {
			t.Errorf("%s is not described in cases.json", e.Name())
		}
	}
}

func TestSummaryIsTheListProjection(t *testing.T) {
	c, err := Load()
	if err != nil {
		t.Fatal(err)
	}
	for _, p := range c.Presets() {
		b, err := json.Marshal(p.Summary())
		if err != nil {
			t.Fatal(err)
		}
		var got map[string]any
		if err := json.Unmarshal(b, &got); err != nil {
			t.Fatal(err)
		}
		if !reflect.DeepEqual(got, row(p)) {
			t.Fatalf("summary of %s carries more than id, title, description, scope and group: %s", p.ID, b)
		}
	}
}

func TestValidID(t *testing.T) {
	for _, id := range []string{"clarify", "bolder-copy", "context"} {
		if !ValidID(id) {
			t.Errorf("rejected %q", id)
		}
	}
	for _, id := range []string{"", "../clarify", "clarify.md", "a/b", "CLARIFY", "-clarify", "clarify-", "a--b", "a1"} {
		if ValidID(id) {
			t.Errorf("accepted %q", id)
		}
	}
}

// The upstream engine check that SOURCES.md describes. Go's regexp has no lookbehind, so the three exact source-notice
// tokens are blanked first and every remaining "impeccable" is caught.
var (
	engineAllowed = []string{
		"pbakaus/impeccable at commit b5394650b94dbf5e6d03baa8765070bff6aa8d86",
		"`skill/agents/impeccable-documenter.md`",
		"`skill/agents/impeccable-finish-reviewer.md`",
	}
	enginePattern = regexp.MustCompile(`(?i)impeccable|\{\{|\}\}|<skill-base-dir>|<!-- rule:|</?(codex|claude)>|CONTEXT_STALE|NO_PRODUCT_MD|IMAGE_GEN_AVAILABLE`)
)

func engineLeftovers(body string) []string {
	for _, token := range engineAllowed {
		body = strings.ReplaceAll(body, token, " ")
	}
	return enginePattern.FindAllString(body, -1)
}

func TestEngineCheckPattern(t *testing.T) {
	for _, text := range []string{
		"run `impeccable context` first",
		"{{command_prefix}}impeccable polish",
		"write .impeccable/design.json",
		"spawn impeccable-finish-reviewer",
		"`skill/agents/impeccable context`",
		"skill/agents/impeccable-documenter.md",
		"Adapted from Impeccable.",
		"pbakaus/impeccable at commit 0000000",
		"{{model}}", "}}", "<skill-base-dir>/x", "<!-- rule: r1 -->", "<codex>", "</CLAUDE>",
		"CONTEXT_STALE", "no_product_md", "IMAGE_GEN_AVAILABLE",
	} {
		if engineLeftovers(text) == nil {
			t.Errorf("missed %q", text)
		}
	}
	for _, text := range append(engineAllowed, "Source: pbakaus/impeccable at commit b5394650b94dbf5e6d03baa8765070bff6aa8d86, `skill/agents/impeccable-finish-reviewer.md`.") {
		if got := engineLeftovers(text); got != nil {
			t.Errorf("flagged allowed %q: %v", text, got)
		}
	}
}

func TestPresetsKeepNoUpstreamEngine(t *testing.T) {
	entries, err := os.ReadDir("presets")
	if err != nil || len(entries) == 0 {
		t.Fatal(err)
	}
	for _, e := range entries {
		b, err := os.ReadFile(filepath.Join("presets", e.Name()))
		if err != nil {
			t.Fatal(err)
		}
		if got := engineLeftovers(string(b)); got != nil {
			t.Errorf("%s keeps upstream engine text: %q", e.Name(), got)
		}
	}
}

// Presets point to other presets through the shell CLI only.
func TestPresetsNameNoMCP(t *testing.T) {
	entries, err := os.ReadDir("presets")
	if err != nil || len(entries) == 0 {
		t.Fatal(err)
	}
	for _, e := range entries {
		b, err := os.ReadFile(filepath.Join("presets", e.Name()))
		if err != nil {
			t.Fatal(err)
		}
		if strings.Contains(strings.ToLower(string(b)), "mcp") {
			t.Errorf("%s mentions MCP", e.Name())
		}
	}
}

func TestEmbeddedCatalogGroups(t *testing.T) {
	c, err := Load()
	if err != nil {
		t.Fatal(err)
	}
	type groupPresets struct {
		group string
		ids   []string
	}
	want := []groupPresets{
		{"start", []string{"context", "shape", "document", "extract"}},
		{"review", []string{"critique", "audit"}},
		{"refine", []string{"polish", "bolder", "quieter", "layout", "typeset", "colorize"}},
		{"content", []string{"distill", "clarify", "harden", "onboard"}},
		{"explore", []string{"adapt", "animate", "delight", "generate"}},
	}
	var got []groupPresets
	positions := map[string]int{}
	for _, p := range c.Presets() {
		i, seen := positions[p.Group]
		if !seen {
			i = len(got)
			positions[p.Group] = i
			got = append(got, groupPresets{group: p.Group})
		}
		got[i].ids = append(got[i].ids, p.ID)
	}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("catalog group membership, first-appearance order and within-group order: got %v, want %v", got, want)
	}
}

// Design-system canvases live in .doan/ds/; .doan/canvases/design-system.html is a legacy location, so a preset
// that names it must name the new directory in the same sentence.
func TestPresetsFindDesignSystemInDsDirectory(t *testing.T) {
	entries, err := os.ReadDir("presets")
	if err != nil || len(entries) == 0 {
		t.Fatal(err)
	}
	for _, e := range entries {
		b, err := os.ReadFile(filepath.Join("presets", e.Name()))
		if err != nil {
			t.Fatal(err)
		}
		for i, l := range strings.Split(string(b), "\n") {
			if strings.Contains(l, "design-system.html") && !strings.Contains(l, "`.doan/ds/`") {
				t.Errorf("%s:%d names the legacy canvas without .doan/ds/: %q", e.Name(), i+1, l)
			}
		}
	}
}

// document defaults to one canvas per logical unit in .doan/ds/ and never mixes two units in one canvas.
func TestDocumentPresetSplitsDesignSystemByUnit(t *testing.T) {
	b, err := os.ReadFile(filepath.Join("presets", "document.md"))
	if err != nil {
		t.Fatal(err)
	}
	body := string(b)
	for _, s := range []string{"`.doan/ds/`", "one canvas per logical unit", "Never put two units in one canvas", "`.doan/ds/button.html`", "legacy `.doan/canvases/design-system.html`"} {
		if !strings.Contains(body, s) {
			t.Errorf("document preset is missing %q", s)
		}
	}
	if strings.Contains(body, "It lives at `.doan/canvases/design-system.html`") {
		t.Error("document preset still writes the single legacy canvas")
	}
}

// document skips only nonvisual wrappers: a wrapper with its own styling is a shared component and
// gets a canvas, and Verify checks every visual shared component against that narrow exception.
func TestDocumentPresetSkipsOnlyNonvisualWrappers(t *testing.T) {
	b, err := os.ReadFile(filepath.Join("presets", "document.md"))
	if err != nil {
		t.Fatal(err)
	}
	body := string(b)
	for _, s := range []string{
		"nonvisual infrastructure wrappers",
		"a tooltip content wrapper with a project class, is a shared component",
		"every visual shared component in the code has its own canvas",
		"listed with its reason",
	} {
		if !strings.Contains(body, s) {
			t.Errorf("document preset is missing %q", s)
		}
	}
	for _, s := range []string{"skip only utility and wrapper components", "on a canvas or listed as skipped"} {
		if strings.Contains(body, s) {
			t.Errorf("document preset still lets any wrapper be skipped: %q", s)
		}
	}
}

// This test pins short concepts the document preset's tuning depends on, not whole sentences, so rewording a rule keeps
// them green. Behavior is judged by the real-agent scenarios; the output budget by skillOutputBudget.
func TestDocumentPresetKeepsTuningConcepts(t *testing.T) {
	body := strings.ToLower(documentPreset(t))
	for concept, phrases := range map[string][]string{
		"shared counts screens where a person sees a unit": {"seen on two or more screens", "not where the code mounts it", "seen on one screen only"},
		"shared surfaces come from current code":           {"render it now", "sections and controls"},
		"icons come from the project's own source":         {"icon source", "not from memory", "cannot be obtained or reproduced"},
		"rendered canvases are inspected":                  {"look at each canvas rendered", "could not render"},
		"unserved stylesheets are restated partially":      {"only the rules", "whole stylesheet", "preset's disclosed workaround", "convention 7"},
		"shared components get their own canvas":           {"keeps its own canvas", "has its own canvas", "default organization"},
		"every step is drawn":                              {"steps or phases"},
		"generic notes once, disclosures per canvas":       {"generic process notes", "once in the rules document", "even when other canvases", "top of the canvas"},
	} {
		for _, p := range phrases {
			if !strings.Contains(body, p) {
				t.Errorf("document preset lost %s: missing %q", concept, p)
			}
		}
	}
}

func documentPreset(t *testing.T) string {
	t.Helper()
	b, err := os.ReadFile(filepath.Join("presets", "document.md"))
	if err != nil {
		t.Fatal(err)
	}
	return string(b)
}

// This test pins short concepts too, like TestDocumentPresetKeepsTuningConcepts.
func TestDocumentPresetKeepsEvalConcepts(t *testing.T) {
	c, err := Load()
	if err != nil {
		t.Fatal(err)
	}
	// The description must fit maintaining a design-system reference after a code change, not plain doan setup.
	p, _ := c.Lookup("document")
	desc := strings.ToLower(p.Description)
	for _, s := range []string{"update", "code change", "not for plain doan setup"} {
		if !strings.Contains(desc, s) {
			t.Errorf("document description lost maintenance fit: missing %q in %q", s, p.Description)
		}
	}
	// Open decisions live only in the rules document; a canvas still discloses what it draws that is not in code.
	body := strings.ToLower(documentPreset(t))
	for _, s := range []string{"open decisions live only in the rules document", "canvases do not repeat them", "proposed or unconfirmed value it draws", "never say a decision is marked on a canvas"} {
		if !strings.Contains(body, s) {
			t.Errorf("document preset lost the document-only open-decision rule: missing %q", s)
		}
	}
	for _, s := range []string{"the document holds every open item a canvas shows", "open items in both artifacts", "also appears on that canvas", "only if that canvas shows it", "open decisions that concern it", "an open decision)"} {
		if strings.Contains(body, s) {
			t.Errorf("document preset still puts open decisions on canvases: %q", s)
		}
	}
}

// Preset wording that fixes agent usability issues pins short concepts, like TestDocumentPresetKeepsTuningConcepts.
func TestPresetsKeepAgentEvalFixes(t *testing.T) {
	for _, c := range []struct {
		preset, issue string
		phrases       []string
	}{
		{"document", "state samples name their tokens", []string{"labeled with its state and the token variables it uses"}},
		{"distill", "sameness comes from what is shown", []string{"do not assume a difference nothing shows"}},
		{"generate", "behavior claims come from supplied truth", []string{"product behavior (defaults, timing, what a user can change later)"}},
	} {
		b, err := os.ReadFile(filepath.Join("presets", c.preset+".md"))
		if err != nil {
			t.Fatal(err)
		}
		body := strings.Join(strings.Fields(string(b)), " ")
		for _, p := range c.phrases {
			if !strings.Contains(body, p) {
				t.Errorf("%s preset lost %s: missing %q", c.preset, c.issue, p)
			}
		}
	}
}

// Design guidance the presets share pins short concepts, like TestDocumentPresetKeepsTuningConcepts, case-insensitively.
func TestPresetsKeepRefreshedGuidance(t *testing.T) {
	sideBar := []string{"a bar down one side of a rounded box", "a full border, a tint, or a leading icon"}
	hover := []string{"never moves a neighbor or takes its pointer target", "let a child carry the motion", "wait for the pointer to settle"}
	opticalAlignment := []string{"text-box: trim-both cap alphabetic", "size-adjust", "centered caps are not a centered word"}
	emptyWeight := []string{"a first-use empty state", "a user-cleared state stays light", "a no-results state mostly needs a way out"}
	systemIntent := []string{"intent, not a property list", "group colors by role", "merge near-identical values", "root background"}
	for _, c := range []struct {
		preset, issue string
		phrases       []string
	}{
		{"animate", "hover moves a child, not the hovered element", hover},
		{"animate", "reduced motion is compared with the full motion", []string{"side by side with the full motion", "a shorter duration alone"}},
		{"adapt", "hover moves a child, not the hovered element", hover},
		{"adapt", "focus reveals stay off the board", []string{"a reveal that focus opens", "because the click focuses it", "data-doan-prototype"}},
		{"typeset", "optical alignment of labels", opticalAlignment},
		{"polish", "optical alignment of labels", opticalAlignment},
		{"polish", "no side bars on rounded boxes", sideBar},
		{"critique", "no side bars on rounded boxes", sideBar},
		{"audit", "no side bars on rounded boxes", sideBar},
		{"generate", "no side bars on rounded boxes", sideBar},
		{"audit", "RTL signals are checked, not assumed", []string{`dir="rtl"`, "a signal to check in the rendering, not a defect", "translatex(-50%)", "an rtl-script `lang` without `dir`"}},
		{"quieter", "text on color uses a darker shade", []string{"a darker shade of that color, not transparency", "whatever sits behind"}},
		{"distill", "semantic colors survive palette cuts", []string{"decorative or brand colors", "keep semantic colors", "a cue besides color"}},
		{"onboard", "empty states weigh by type", emptyWeight},
		{"harden", "empty states weigh by type", emptyWeight},
		{"shape", "product questions propose no look", []string{"propose no look of your own", "a direction named in a question"}},
		{"document", "a design system is recorded by intent", systemIntent},
		{"extract", "a design system is extracted by intent", systemIntent},
		{"generate", "placeholders look like placeholders", []string{"a placeholder reads as a placeholder"}},
	} {
		b, err := os.ReadFile(filepath.Join("presets", c.preset+".md"))
		if err != nil {
			t.Fatal(err)
		}
		body := strings.ToLower(strings.Join(strings.Fields(string(b)), " "))
		for _, p := range c.phrases {
			if !strings.Contains(body, strings.ToLower(p)) {
				t.Errorf("%s preset lost %s: missing %q", c.preset, c.issue, p)
			}
		}
	}
}

// Ordinary clicks on the board select and never reach the canvas, so the motion presets' Doan sections keep the three
// ways (still states, looping or :hover board motion, a prototype frame for the rest) and put no click trigger on the
// board. The open offer is limited to frames `doan open` can find.
func TestMotionPresetsKeepClicksOffTheBoard(t *testing.T) {
	offer := []string{
		"name that frame in your answer as the one to Play",
		"Offer to open it with `doan open <canvas path> --frame <id> --prototype` only when the CLI can open it",
		"the frame is in the file (not added by a script at load)",
		"the canvas is not in a subfolder of `.doan/canvases/` or `.doan/ds/`",
	}
	shared := append([]string{
		"an ordinary click selects instead of reaching the canvas",
		"when it belongs to an existing frame, mark that frame instead of drawing a copy",
		"Put no replay button or other click trigger on the board.",
		"A reveal that focus opens",
		"because the click focuses it",
	}, offer...)
	for _, c := range []struct {
		preset   string
		section  []string
		anywhere []string
	}{
		{"animate", []string{
			"annotate the trigger, properties, duration, easing, and the reduced-motion alternative",
			"draw the key states (start, end, and any meaningful intermediate state) as elements or frames side by side",
			"on the board, implement the motion in canvas CSS as a looping animation or a `:hover` trigger (it works under the Select tool)",
			"build motion that needs a click, runs once, or is scroll-driven in a frame marked `data-doan-prototype` (Doan guide convention 14)",
		}, []string{"already-visible default"}},
		{"delight", []string{
			"Draw the moment's states side by side",
			"implement it on the board in canvas CSS as a looping animation or a `:hover` trigger (it works under the Select tool)",
			"Build a moment that needs a click, runs once, or is scroll-driven in a frame marked `data-doan-prototype` (Doan guide convention 14)",
			"Annotate what a still drawing cannot show: trigger, duration, sound or haptic behavior, frequency limits, and the reduced-motion or muted alternative",
		}, nil},
	} {
		b, err := os.ReadFile(filepath.Join("presets", c.preset+".md"))
		if err != nil {
			t.Fatal(err)
		}
		body := string(b)
		_, section, ok := strings.Cut(body, "## Apply the change in Doan\n")
		if !ok {
			t.Fatalf("%s preset has no Doan section", c.preset)
		}
		section, _, _ = strings.Cut(section, "\n## ")
		section = strings.Join(strings.Fields(section), " ")
		for _, p := range append(c.section, shared...) {
			if !strings.Contains(section, p) {
				t.Errorf("%s Doan section misses %q", c.preset, p)
			}
		}
		for _, gone := range []string{"replay control", "visible trigger"} {
			if strings.Contains(strings.ToLower(section), gone) {
				t.Errorf("%s Doan section still suggests a %s", c.preset, gone)
			}
		}
		body = strings.Join(strings.Fields(body), " ")
		for _, p := range c.anywhere {
			if !strings.Contains(body, p) {
				t.Errorf("%s preset misses %q", c.preset, p)
			}
		}
	}
}

func TestPresetsRequireEditedPathsWhenPassingCheck(t *testing.T) {
	c, err := Load()
	if err != nil {
		t.Fatal(err)
	}
	pathless := regexp.MustCompile("(?i)(make `doan check( --json)?` pass|passes? `doan check( --json)?`|`doan check( --json)?` passes|a passing `doan check( --json)?`)")
	for _, p := range c.Presets() {
		body, _ := c.Body(p.ID, "dev")
		if match := pathless.FindString(body); match != "" {
			t.Errorf("preset %s has a path-less check instruction: %s", p.ID, match)
		}
	}
}
