package canvas

import (
	"reflect"
	"testing"
)

func parseComponents(t *testing.T, body string) []Component {
	t.Helper()
	c, err := Parse(".doan/canvases/a.html", []byte(`<head></head><body>`+body+`</body>`))
	if err != nil {
		t.Fatal(err)
	}
	return c.Components
}

func TestParseComponents(t *testing.T) {
	for _, tt := range []struct {
		name, body string
		want       []Component
	}{
		{"none", `<div data-doan-frame="a"></div>`, []Component{}},
		{"outside every frame", `<button data-doan-component="controls/button"></button>`, []Component{{Value: "controls/button"}}},
		{"element id and enclosing frame", `<div data-doan-frame="a"><button data-doan-id="save" data-doan-component="controls/button"></button></div>`,
			[]Component{{Value: "controls/button", Element: "save", Frame: "a"}}},
		{"innermost frame", `<div data-doan-frame="a"><div data-doan-frame="b"><i data-doan-component="x/y"></i></div></div>`,
			[]Component{{Value: "x/y", Frame: "b"}}},
		{"on a frame element", `<div data-doan-frame="a"><div data-doan-frame="b" data-doan-component="x/y"></div></div>`,
			[]Component{{Value: "x/y", Frame: "b"}}},
		{"values are kept as written", "<i data-doan-component=\" Controls/button \"></i><i data-doan-component=\"\"></i><i data-doan-component></i>",
			[]Component{{Value: " Controls/button "}, {Value: ""}, {Value: ""}}},
		{"only the first attribute counts", `<i data-doan-component="a/b" data-doan-component="c/d" data-doan-id="one" data-doan-id="two"></i>`,
			[]Component{{Value: "a/b", Element: "one"}}},
		{"in an svg element", `<svg><g data-doan-component="a/b"></g></svg>`, []Component{{Value: "a/b"}}},
		{"inside template", `<template><i data-doan-component="a/b"></i></template><i data-doan-component="c/d"></i>`, []Component{{Value: "c/d"}}},
		// The parser ignores the self-closing flag on <template>, at any depth.
		{"after a nested self-closing template", `<div><template/><i data-doan-component="a/b"></i></template><i data-doan-component="c/d"></i></div>`,
			[]Component{{Value: "c/d"}}},
	} {
		t.Run(tt.name, func(t *testing.T) {
			got := append([]Component{}, parseComponents(t, tt.body)...)
			if !reflect.DeepEqual(got, tt.want) {
				t.Fatalf("components %q, want %q", got, tt.want)
			}
		})
	}
}
