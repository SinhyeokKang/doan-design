package canvas

import (
	"os"
	"path/filepath"
	"reflect"
	"testing"
)

func listed(c Canvas) any {
	return []any{c.Path, c.ID, c.HasID, c.IDDup, c.Title, c.Width, c.WidthRaw, c.HasWidth, c.WidthDup, c.Frames}
}

// ParseListing is Parse for `doan ls`: the same listed fields, and none of what only `doan check` reads, which
// would otherwise be computed and held for every canvas.
func TestParseListingListsWhatParseListsAndKeepsNoCheckData(t *testing.T) {
	rich := `<head><meta name="doan:canvas" content="home"><meta name="doan:canvas" content="other">
<meta name="doan:width" content="800"><title> Home
 page </title><link rel="stylesheet" href="a.css"><style>:root{--a:1px} .x{background:url(https://example.com/a.png)}</style></head>
<body><meta name="doan:width" content="9">
<div data-doan-frame="one" data-doan-title="One" data-doan-implements="src/a.ts" data-doan-prototype="390x844" data-doan-id="a">
<div data-doan-frame="inner" data-doan-component="card" data-doan-goto="one" style="color:var(--a)" onclick="x()"></div></div>
<template><div data-doan-frame="hidden"></div></template>
<script>1</script><script src="a.js"></script><svg><use href="icons.svg#a"></use></svg><button>b</button><div></p></body>`
	inputs := map[string]string{"rich.html": rich, "empty.html": ""}
	paths, err := filepath.Glob("testdata/*.html")
	if err != nil {
		t.Fatal(err)
	}
	for _, p := range paths {
		b, err := os.ReadFile(p)
		if err != nil {
			t.Fatal(err)
		}
		inputs[p] = string(b)
	}
	for name, input := range inputs {
		full, err := Parse(name, []byte(input))
		if err != nil {
			t.Fatal(name, err)
		}
		light, err := ParseListing(name, []byte(input))
		if err != nil {
			t.Fatal(name, err)
		}
		if !reflect.DeepEqual(listed(light), listed(full)) {
			t.Errorf("%s: ParseListing lists %+v, Parse %+v", name, listed(light), listed(full))
		}
		if light.Elements != nil || len(light.Malformed)+len(light.InlineScripts)+len(light.ScriptSrcs)+len(light.Links)+len(light.ExternalURLs)+len(light.DoanIDs)+len(light.UseRefs)+len(light.Components)+len(light.Gotos)+len(light.BoardControls)+len(light.ClickHandlers)+len(light.Styles.Defs)+len(light.Styles.URLs) != 0 {
			t.Errorf("%s: ParseListing kept check data: %+v", name, light)
		}
	}
}
