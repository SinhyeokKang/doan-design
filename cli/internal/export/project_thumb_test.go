package export

import (
	"bytes"
	"encoding/base64"
	"encoding/binary"
	"encoding/json"
	"image"
	"image/color"
	"image/jpeg"
	"image/png"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/SinhyeokKang/doan-design/cli/internal/thumbnail"
)

func TestProjectThumb(t *testing.T) {
	data, err := os.ReadFile("../../../schema/fixtures/project-thumb/cases.json")
	if err != nil {
		t.Fatal(err)
	}
	var cases []struct{ Name, Hue, Initial string }
	if err := json.Unmarshal(data, &cases); err != nil {
		t.Fatal(err)
	}
	for _, c := range cases {
		if h, i := projectHue(c.Name), projectInitial(c.Name); h != c.Hue || i != c.Initial {
			t.Errorf("thumbnail(%q) = (%q, %q), want (%q, %q)", c.Name, h, i, c.Hue, c.Initial)
		}
	}
}

func TestAssembleEscapesProject(t *testing.T) {
	page, err := Assemble(Meta{Project: "<&{{NAME}}", Name: "board", Width: 100}, noFrames, nil)
	if err != nil {
		t.Fatal(err)
	}
	for _, want := range []string{">&lt;<", ">&lt;&amp;{{NAME}}</span>"} {
		if !strings.Contains(string(page), want) {
			t.Errorf("missing %q", want)
		}
	}
}

func thumbPNG(t *testing.T) []byte {
	t.Helper()
	img := image.NewNRGBA(image.Rect(0, 0, 4, 4))
	img.Set(1, 1, color.NRGBA{R: 200, A: 255})
	var out bytes.Buffer
	if err := png.Encode(&out, img); err != nil {
		t.Fatal(err)
	}
	return out.Bytes()
}

func TestProjectThumbnailWithoutImageIsTheInitial(t *testing.T) {
	got := projectThumbnail(Meta{Project: "northwind"})
	want := `<span class="shell-thumbnail hue-` + projectHue("northwind") + `" aria-hidden="true">N</span>`
	if got != want {
		t.Errorf("projectThumbnail = %q, want %q", got, want)
	}
	if got := projectThumbnail(Meta{Project: "<b>"}); !strings.Contains(got, ">&lt;</span>") {
		t.Errorf("initial is not escaped: %q", got)
	}
}

func TestAssembleShowsTheProjectImageInTheCrumb(t *testing.T) {
	data := thumbPNG(t)
	page, err := Assemble(Meta{Project: "northwind", Name: "board", Width: 100, Thumbnail: data}, noFrames, nil)
	if err != nil {
		t.Fatal(err)
	}
	_, rest, _ := strings.Cut(string(page), "<header ")
	header, _, _ := strings.Cut(rest, "</header>")
	image := `<img class="shell-thumbnail" alt="" aria-hidden="true" style="object-fit:cover;background:var(--surface-panel)" src="data:image/png;base64,` + base64.StdEncoding.EncodeToString(data) + `">`
	if want := `>` + image + `<span class="doan-canvas-project-name">northwind</span>`; !strings.Contains(header, want) {
		t.Errorf("crumb does not hold the image before the name")
	}
	if strings.Contains(header, "hue-") || strings.Contains(header, ">N</span>") {
		t.Errorf("crumb still draws the initial")
	}
	if strings.Count(string(page), "data:image/png;base64,") != 1 {
		t.Errorf("the image is not in the page exactly once")
	}
}

func TestAssembleWithoutImageIsTheSamePageAsWithAnEmptyOne(t *testing.T) {
	a, err := Assemble(Meta{Project: "northwind", Name: "board", Width: 100}, noFrames, nil)
	if err != nil {
		t.Fatal(err)
	}
	b, err := Assemble(Meta{Project: "northwind", Name: "board", Width: 100, Thumbnail: []byte{}}, noFrames, nil)
	if err != nil {
		t.Fatal(err)
	}
	if !bytes.Equal(a, b) || !strings.Contains(string(a), `<span class="shell-thumbnail hue-`+projectHue("northwind")+`" aria-hidden="true">N</span>`) {
		t.Error("an empty image does not draw the initial")
	}
}

func TestPrototypeExportCarriesNoProjectImage(t *testing.T) {
	proto := Proto{Frame: "a", Frames: []ProtoFrame{{ID: "a"}}}
	page, err := AssemblePrototype(Meta{Project: "northwind", Name: "board", Width: 100, Thumbnail: thumbPNG(t)}, proto, []byte(`<!doctype html><html><head></head><body><div data-doan-frame="a"></div></body></html>`))
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(string(page), "data:image/png") || strings.Contains(string(page), "shell-thumbnail") {
		t.Error("a prototype page holds the project image")
	}
}

func TestThumbnailPNG(t *testing.T) {
	valid := thumbPNG(t)
	var jpg bytes.Buffer
	if err := jpeg.Encode(&jpg, image.NewRGBA(image.Rect(0, 0, 4, 4)), nil); err != nil {
		t.Fatal(err)
	}
	huge := append([]byte(nil), valid...)
	binary.BigEndian.PutUint32(huge[16:], 30000)
	binary.BigEndian.PutUint32(huge[20:], 30000)
	wide := append([]byte(nil), valid...)
	binary.BigEndian.PutUint32(wide[16:], thumbnail.StoredMaxSide+1)
	edge := append([]byte(nil), valid...)
	binary.BigEndian.PutUint32(edge[16:], thumbnail.StoredMaxSide)
	binary.BigEndian.PutUint32(edge[20:], thumbnail.StoredMaxSide)
	for _, c := range []struct {
		name string
		data []byte
		size int64
		want bool
	}{
		{"a PNG", valid, int64(len(valid)), true},
		{"a JPEG, which export never embeds", jpg.Bytes(), int64(jpg.Len()), false},
		{"a truncated header", valid[:20], 20, false},
		{"a header over the side limit", huge, int64(len(huge)), false},
		{"a PNG over the stored byte cap", valid, thumbnail.StoredMaxBytes + 1, false},
		{"a PNG at the stored byte cap", valid, thumbnail.StoredMaxBytes, true},
		{"a header over the stored side cap", wide, int64(len(wide)), false},
		{"a header at the stored side cap", edge, int64(len(edge)), true},
		{"empty", nil, 0, false},
		{"text", []byte("<svg></svg>"), 11, false},
	} {
		if got := ThumbnailPNG(c.data, c.size); got != c.want {
			t.Errorf("%s: ThumbnailPNG = %v, want %v", c.name, got, c.want)
		}
	}
}

func TestReadThumbnail(t *testing.T) {
	dir := t.TempDir()
	valid := thumbPNG(t)
	write := func(name string, data []byte) string {
		path := filepath.Join(dir, name)
		if err := os.WriteFile(path, data, 0o644); err != nil {
			t.Fatal(err)
		}
		return path
	}
	if got := ReadThumbnail(write("ok.png", valid)); !bytes.Equal(got, valid) {
		t.Error("a PNG file is not read back")
	}
	for name, path := range map[string]string{
		"missing":       filepath.Join(dir, "missing.png"),
		"not an image":  write("text.png", []byte("hello")),
		"a JPEG":        write("a.png", []byte{0xFF, 0xD8, 0xFF, 0xE0}),
		"a folder":      dir,
		"empty file":    write("empty.png", nil),
		"oversize file": write("big.png", append(append([]byte(nil), valid...), make([]byte, thumbnail.StoredMaxBytes)...)),
	} {
		if got := ReadThumbnail(path); got != nil {
			t.Errorf("%s: read %d bytes, want none", name, len(got))
		}
	}
}
