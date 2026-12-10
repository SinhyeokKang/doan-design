package export

import "testing"

// After opening, the handle's final path must still lie under the root's: a segment swapped for a junction between the
// check and the open lands elsewhere. Windows paths compare without case.
func TestInsideFinalRoot(t *testing.T) {
	for _, tt := range []struct {
		root, final string
		inside      bool
	}{
		{`\\?\C:\Users\홍길동\Repo`, `\\?\C:\Users\홍길동\Repo\.doan\assets\a.css`, true},
		{`\\?\C:\Users\홍길동\Repo`, `\\?\c:\users\홍길동\REPO\a.css`, true},
		{`\\?\C:\Repo\`, `\\?\C:\Repo\a.css`, true},
		{`\\?\C:\Repo`, `\\?\C:\Repo2\a.css`, false},
		{`\\?\C:\Repo`, `\\?\C:\Repo`, false},
		{`\\?\C:\Repo`, `\\?\C:\Secrets\a.css`, false},
		{`\\?\C:\Repo`, `\\?\D:\Repo\a.css`, false},
		{`\\?\UNC\srv\share\Repo`, `\\?\UNC\srv\share\repo\a.css`, true},
	} {
		if got := insideFinalRoot(tt.root, tt.final); got != tt.inside {
			t.Errorf("insideFinalRoot(%q, %q) = %v, want %v", tt.root, tt.final, got, tt.inside)
		}
	}
}
