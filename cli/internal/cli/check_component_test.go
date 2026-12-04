package cli

import (
	"fmt"
	"os"
	"path/filepath"
	"reflect"
	"testing"
)

const (
	componentScreen = ".doan/canvases/checkout.html"
	componentDS     = ".doan/ds/controls.html"
)

func componentCanvas(id, body string) string {
	return fmt.Sprintf(`<head><meta name="doan:canvas" content="%s"><meta name="doan:width" content="800"></head><body>%s</body>`, id, body)
}

// componentRepo holds two design system canvases, a screen with a good marker, a broken one for each and an
// error of its own, and a canvas that has nothing to do with "controls".
func componentRepo(t *testing.T) string {
	t.Helper()
	root := initialized(t)
	putFile(t, root, componentDS, componentCanvas("controls", `<div data-doan-frame="button"></div>`))
	putFile(t, root, ".doan/ds/forms.html", componentCanvas("forms", `<div data-doan-frame="field"></div>`))
	putFile(t, root, componentScreen, componentCanvas("checkout", `<div data-doan-frame="main" data-doan-prototype="x">`+
		`<button data-doan-component="controls/button"></button><button data-doan-component="controls/gone"></button>`+
		`<input data-doan-component="forms/gone"></div>`))
	putFile(t, root, ".doan/canvases/other.html", componentCanvas("other", `<div data-doan-frame="" data-doan-component="nope/nope"></div>`))
	return root
}

func componentRun(t *testing.T, root string, exit int, args ...string) ([]string, map[string]any) {
	t.Helper()
	got := checkJSON(t, root, exit, args...)["result"].(map[string]any)
	lines := []string{}
	for _, f := range got["findings"].([]any) {
		f := f.(map[string]any)
		value, _ := f["value"].(string)
		lines = append(lines, f["path"].(string)+" "+f["code"].(string)+" "+value)
	}
	return lines, got["summary"].(map[string]any)
}

func wantComponentRun(t *testing.T, root string, args []string, canvases int, want ...string) {
	t.Helper()
	exit := 0
	if len(want) > 0 {
		exit = 4
	}
	lines, summary := componentRun(t, root, exit, args...)
	if !reflect.DeepEqual(lines, append([]string{}, want...)) {
		t.Fatalf("findings %q want %q", lines, want)
	}
	if !reflect.DeepEqual(summary, map[string]any{"canvases": float64(canvases), "errors": float64(len(want)), "warnings": 0.0}) {
		t.Fatalf("summary %v want %d canvases", summary, canvases)
	}
}

func TestCheckDesignSystemPathReportsMarkersThatNameIt(t *testing.T) {
	root := componentRepo(t)
	broken := componentScreen + " component_not_found controls/gone"
	wantComponentRun(t, root, []string{componentDS}, 2, broken)
	wantComponentRun(t, root, []string{filepath.Join(root, componentDS)}, 2, broken)
	_, out, _ := runCheck(root, componentDS)
	if want := "2 canvases in scope (4 checked)\n"; len(out) < len(want) || out[:len(want)] != want {
		t.Fatal(out)
	}
}

func TestCheckDesignSystemPathWithoutBrokenMarkersCountsOnlyItself(t *testing.T) {
	root := componentRepo(t)
	putFile(t, root, componentScreen, componentCanvas("checkout", `<button data-doan-component="controls/button"></button>`))
	wantComponentRun(t, root, []string{componentDS}, 1)
}

func TestCheckMovedDesignSystemPathReportsMarkersThatStillNameIt(t *testing.T) {
	root := componentRepo(t)
	moved := ".doan/canvases/controls.html"
	if e := os.Rename(filepath.Join(root, componentDS), filepath.Join(root, moved)); e != nil {
		t.Fatal(e)
	}
	wantComponentRun(t, root, []string{moved}, 2,
		componentScreen+" component_not_found controls/button",
		componentScreen+" component_not_found controls/gone")
}

func TestCheckDesignSystemAndScreenPathsReportEachMarkerOnce(t *testing.T) {
	root := componentRepo(t)
	wantComponentRun(t, root, []string{componentDS, componentScreen, componentDS}, 2,
		componentScreen+" component_not_found controls/gone",
		componentScreen+" component_not_found forms/gone",
		componentScreen+" invalid_prototype_size x")
}

func TestCheckScreenPathKeepsToItsOwnFindings(t *testing.T) {
	root := componentRepo(t)
	wantComponentRun(t, root, []string{componentScreen}, 1,
		componentScreen+" component_not_found controls/gone",
		componentScreen+" component_not_found forms/gone",
		componentScreen+" invalid_prototype_size x")
}

// A stylesheet path names no canvas, so a design system canvas it brings into scope pulls in no markers.
func TestCheckStylesheetPathTargetsNoMarkers(t *testing.T) {
	root := componentRepo(t)
	putFile(t, root, ".doan/assets/ds.css", "")
	putFile(t, root, componentDS, `<head><meta name="doan:canvas" content="controls"><meta name="doan:width" content="800"><link rel="stylesheet" href="../assets/ds.css"></head><body><div data-doan-frame="button"></div></body>`)
	wantComponentRun(t, root, []string{".doan/assets/ds.css"}, 1)
}

func TestCheckDeletedDesignSystemPath(t *testing.T) {
	root := componentRepo(t)
	if e := os.Remove(filepath.Join(root, componentDS)); e != nil {
		t.Fatal(e)
	}
	failure(t, root, "canvas_not_found", "check", componentDS)
	lines, summary := componentRun(t, root, 4, ".doan/config.json")
	want := []string{
		componentScreen + " component_not_found controls/button",
		componentScreen + " component_not_found controls/gone",
		componentScreen + " component_not_found forms/gone",
		componentScreen + " invalid_prototype_size x",
		".doan/canvases/other.html component_not_found nope/nope",
		".doan/canvases/other.html empty_frame_id ",
	}
	if !reflect.DeepEqual(lines, want) {
		t.Fatalf("%q", lines)
	}
	if summary["canvases"] != 3.0 {
		t.Fatal(summary)
	}
}

// Pins a limit: after a canvas id changes, its new path no longer finds the markers that name the old id.
func TestCheckRenamedDesignSystemIDMissesOldMarkers(t *testing.T) {
	root := componentRepo(t)
	putFile(t, root, componentDS, componentCanvas("buttons", `<div data-doan-frame="button"></div>`))
	wantComponentRun(t, root, []string{componentDS}, 1)
}
