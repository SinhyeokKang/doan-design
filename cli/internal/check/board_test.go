package check

import (
	"strings"
	"testing"
)

const boardSentence = "board clicks only select, so this click control does nothing on the board; move the click behavior into a frame marked with data-doan-prototype or draw each state as its own frame."

func boardInput(body string, scripts ...Script) Input {
	in := base()
	in.Canvases[0] = parse(".doan/canvases/a.html", metadata, body)
	if len(scripts) > 0 {
		in.Scripts = map[string][]Script{".doan/canvases/a.html": scripts}
	}
	return in
}

func boardValues(t *testing.T, in Input) []string {
	t.Helper()
	out := []string{}
	for _, f := range codes(Run(in), "board_click_control") {
		if f.Severity != "warning" {
			t.Errorf("%s is %s; want warning", f.Value, f.Severity)
		}
		if !strings.HasSuffix(f.Message, boardSentence) {
			t.Errorf("message %q does not end with the board sentence", f.Message)
		}
		out = append(out, f.Value)
	}
	return out
}

func sameValues(t *testing.T, got []string, want ...string) {
	t.Helper()
	if want == nil {
		want = []string{}
	}
	if strings.Join(got, "|") != strings.Join(want, "|") {
		t.Errorf("board_click_control values = %q; want %q", got, want)
	}
}

const previewScript = `document.addEventListener("click", (e) => { const b = e.target.closest("[data-preview]"); if (b) show(b.dataset.preview); });`

// The draft that started this rule: preview buttons outside the frames and a document click listener in a local
// script, while the frame itself can play.
func TestBoardClickControlPreviewButtons(t *testing.T) {
	in := boardInput(`<div class="draft-actions"><button data-preview="default">Default</button><button data-preview="loading">Loading</button></div>
<div data-doan-frame="panel" data-doan-prototype="390x844"></div>`, Script{Path: ".doan/assets/preview.js", Text: previewScript})
	got := codes(Run(in), "board_click_control")
	if len(got) != 1 {
		t.Fatalf("findings = %#v; want one", got)
	}
	f := got[0]
	if f.Value != "<button>" || f.Path != ".doan/canvases/a.html" || f.Canvas != "one" || f.Frame != "" {
		t.Errorf("finding = %#v", f)
	}
	if f.Message != "<button> outside every frame: "+boardSentence {
		t.Errorf("message = %q", f.Message)
	}
}

func TestBoardClickControlWithoutFrames(t *testing.T) {
	sameValues(t, boardValues(t, boardInput(`<button>Go</button>`)), "<button>")
	sameValues(t, boardValues(t, boardInput(`<script>`+previewScript+`</script>`)), "click listener in an inline script")
	sameValues(t, boardValues(t, boardInput(``)))
}

func TestBoardClickControlEveryControlKind(t *testing.T) {
	in := boardInput(`<input><input type="hidden"><select></select><textarea></textarea><details><summary>s</summary></details>
<div role="button"></div><div contenteditable></div><div contenteditable="false"></div>`)
	sameValues(t, boardValues(t, in), "<input>", "<select>", "<summary>", "<textarea>", "[contenteditable]", "[role=button]")
}

func TestBoardClickControlHandlers(t *testing.T) {
	playable := `<div data-doan-frame="p" data-doan-prototype="390x844"><button onclick="a()">x</button><div data-doan-frame="inner"><i onclick="b()"></i></div></div>`
	sameValues(t, boardValues(t, boardInput(playable)))

	// A mockup button in a frame that cannot play is not reported; its handler is.
	mockup := `<div data-doan-frame="m"><button onclick="a()" onpointerup="c()">x</button><span onkeydown="k()"></span></div>`
	in := boardInput(mockup)
	got := codes(Run(in), "board_click_control")
	sameValues(t, boardValues(t, in), "onclick", "onpointerup")
	for _, f := range got {
		if f.Frame != "m" {
			t.Errorf("%s frame = %q; want m", f.Value, f.Frame)
		}
		if f.Message != f.Value+" outside every playable frame: "+boardSentence {
			t.Errorf("message = %q", f.Message)
		}
	}

	// An unmarked frame, or a broken mark, does not play.
	sameValues(t, boardValues(t, boardInput(`<div data-doan-frame="m" data-doan-prototype="390"><i onmousedown="a()"></i></div>`)), "onmousedown")
	// Outside every frame, the element and its handler are each reported.
	sameValues(t, boardValues(t, boardInput(`<button onclick="a()">x</button>`)), "<button>", "onclick")
}

func TestBoardClickControlScripts(t *testing.T) {
	listener := Script{Path: ".doan/assets/a.js", Text: `el.onclick = go; el.addEventListener("pointerdown", go)`}
	inline := `<script>el.addEventListener("mouseup", go)</script>`
	frame := `<div data-doan-frame="m"></div>`
	sameValues(t, boardValues(t, boardInput(frame+inline, listener)),
		"click listener in .doan/assets/a.js", "mouseup listener in an inline script", "pointerdown listener in .doan/assets/a.js")

	// A canvas with a playable frame is not checked for listeners.
	playable := `<div data-doan-frame="m"></div><div data-doan-frame="p" data-doan-prototype="390x844"></div>`
	sameValues(t, boardValues(t, boardInput(playable+inline, listener)))

	// Other events are not listeners this rule watches.
	sameValues(t, boardValues(t, boardInput(frame+`<script>el.addEventListener("keydown", go)</script>`)))

	in := boardInput(frame, listener)
	for _, f := range codes(Run(in), "board_click_control") {
		if f.Message != f.Value+", with no playable frame in the canvas: "+boardSentence {
			t.Errorf("message = %q", f.Message)
		}
	}
}

func TestBoardClickControlFoldsRepeats(t *testing.T) {
	in := boardInput(`<button>a</button><button>b</button><button>c</button><div data-doan-frame="m"><i onclick="a()"></i><i onclick="b()"></i></div>
<script>a.addEventListener("click",f)</script><script>b.addEventListener("click",f)</script>`)
	sameValues(t, boardValues(t, in), "<button>", "click listener in an inline script", "onclick")
}

func TestBoardClickControlKeepsOKAndExit(t *testing.T) {
	in := boardInput(`<button>Go</button>`)
	s := Summarize(Run(in), 1)
	if s.Errors != 0 || s.Warnings != 1 {
		t.Errorf("summary = %+v; want 0 errors, 1 warning", s)
	}
}

func TestBoardClickControlOutsideScope(t *testing.T) {
	in := boardInput(`<button>Go</button>`)
	in.Scope = map[string]bool{".doan/canvases/other.html": true}
	sameValues(t, boardValues(t, in))
}
