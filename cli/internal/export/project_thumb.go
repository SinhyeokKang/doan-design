package export

import (
	"encoding/base64"
	"html"
	"io"
	"os"
	"path/filepath"
	"strings"
	"unicode"

	"github.com/SinhyeokKang/doan-design/cli/internal/thumbnail"
	"golang.org/x/text/cases"
	"golang.org/x/text/language"
)

// jsTrim is JavaScript's String.prototype.trim, so names match the app's: Unicode White_Space without U+0085,
// plus U+FEFF.
func jsTrim(s string) string {
	return strings.TrimFunc(s, func(r rune) bool {
		return r == '\uFEFF' || (r != '\u0085' && unicode.IsSpace(r))
	})
}

func projectHue(name string) string {
	hues := [...]string{"rose", "orange", "amber", "emerald", "teal", "sky", "indigo", "fuchsia"}
	hash := uint32(5381)
	for _, point := range jsTrim(name) {
		hash = hash*33 ^ uint32(point)
	}
	return hues[hash%uint32(len(hues))]
}

func projectInitial(name string) string {
	for _, point := range jsTrim(name) {
		// Full uppercase can expand the initial, as in "ß" to "SS".
		return cases.Upper(language.Und).String(string(point))
	}
	return "?"
}

// projectThumbnail is the THUMB value: the project image as a data URL when the page has one, else the initial on
// the project's hue. The image's cover fit and panel backdrop are inline so a page without one carries no extra rule.
func projectThumbnail(m Meta) string {
	if len(m.Thumbnail) > 0 {
		return `<img class="shell-thumbnail" alt="" aria-hidden="true" style="object-fit:cover;background:var(--surface-panel)" src="data:image/png;base64,` + base64.StdEncoding.EncodeToString(m.Thumbnail) + `">`
	}
	return `<span class="shell-thumbnail hue-` + projectHue(m.Project) + `" aria-hidden="true">` + html.EscapeString(projectInitial(m.Project)) + `</span>`
}

// ThumbnailPNG reports whether data, size bytes on disk, is a PNG within the stored file's limits; anything else
// leaves the page with the initial.
func ThumbnailPNG(data []byte, size int64) bool {
	if size > thumbnail.StoredMaxBytes {
		return false
	}
	info, err := thumbnail.Inspect(data, size)
	return err == nil && info.Format == "png" && info.Width <= thumbnail.StoredMaxSide && info.Height <= thumbnail.StoredMaxSide
}

// ReadThumbnail returns the file at path when it is a regular file holding a usable PNG, else nil. A link is not
// followed and the file may be outside the export root: it is the project's shared image.
func ReadThumbnail(path string) []byte {
	link, err := os.Lstat(path)
	if err != nil || !link.Mode().IsRegular() || link.Size() > thumbnail.StoredMaxBytes {
		return nil
	}
	f, err := os.Open(path)
	if err != nil {
		return nil
	}
	defer f.Close()
	if opened, err := f.Stat(); err != nil || !os.SameFile(link, opened) {
		return nil
	}
	data, err := io.ReadAll(io.LimitReader(f, thumbnail.StoredMaxBytes+1))
	if err != nil || !ThumbnailPNG(data, int64(len(data))) {
		return nil
	}
	return data
}

// ReadProjectThumbnail reads `.doan/thumbnail.png` under shared, the main checkout; like the app's readProjectImage,
// a `.doan` that is not a real directory (a link to a folder elsewhere) gives no image.
func ReadProjectThumbnail(shared string) []byte {
	dir := filepath.Join(shared, ".doan")
	if info, err := os.Lstat(dir); err != nil || !info.IsDir() {
		return nil
	}
	return ReadThumbnail(filepath.Join(dir, thumbnail.FileName))
}
