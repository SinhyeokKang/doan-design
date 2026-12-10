package repo

import "testing"

// Windows reads some names as another one, so the app withholds them there too (ARCHITECTURE §3 'Never served'); the
// same names are legal and served on macOS.
func TestWithheldOnWindowsNames(t *testing.T) {
	for _, tt := range []struct {
		path             string
		windows, unixRes bool
	}{
		{"GIT~1/config", true, false},
		{"web/ENV~1.LOC", true, false},
		{".git./config", true, false},
		{".git /HEAD", true, false},
		{".git::$DATA", true, false},
		{".doan/canvases/a.html:", true, false},
		{"icon~2x.png", false, false},
		{"a~b.css", false, false},
		{".doan/canvases/디자인 시안.html", false, false},
		{".git/config", true, true},
		{".env.local", true, true},
		{".gitignore", false, false},
		{".", false, false},
		{"../web/a.css", false, false},
	} {
		if got := withheldOn(tt.path, true); got != tt.windows {
			t.Errorf("withheldOn(%q, windows) = %v, want %v", tt.path, got, tt.windows)
		}
		if got := withheldOn(tt.path, false); got != tt.unixRes {
			t.Errorf("withheldOn(%q, macOS) = %v, want %v", tt.path, got, tt.unixRes)
		}
	}
}
