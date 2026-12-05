package cli

import (
	"bytes"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

// userDataSnapshot lists every entry under dir with its size, so any file `doan check` creates or grows shows up.
func userDataSnapshot(t *testing.T, dir string) []string {
	t.Helper()
	var entries []string
	e := filepath.Walk(dir, func(p string, info os.FileInfo, err error) error {
		if err != nil {
			return err
		}
		entries = append(entries, fmt.Sprintf("%s %d", p, info.Size()))
		return nil
	})
	if e != nil {
		t.Fatal(e)
	}
	return entries
}

func TestCheckWritesNothingUnderUserData(t *testing.T) {
	for _, bad := range []bool{false, true} {
		for _, jsonMode := range []bool{false, true} {
			t.Run(fmt.Sprint(bad, jsonMode), func(t *testing.T) {
				home := t.TempDir()
				for _, key := range []string{"CLAUDE_CODE_SESSION_ID", "CODEX_THREAD_ID", "CODEX_SESSION_ID", "CLAUDE_CONFIG_DIR", "CODEX_HOME"} {
					t.Setenv(key, "")
				}
				t.Setenv("HOME", home)
				for _, p := range []string{".claude", "userData"} {
					if e := os.Mkdir(filepath.Join(home, p), 0700); e != nil {
						t.Fatal(e)
					}
				}
				userData := filepath.Join(home, "userData")
				t.Setenv("DOAN_RUNTIME", filepath.Join(userData, "runtime.json"))
				root := initialized(t)
				t.Chdir(root)
				putFile(t, root, ".doan/canvases/a.html", validCanvas)
				if bad {
					putFile(t, root, ".doan/canvases/a.html", "<html>no metadata</html>")
				}
				args := []string{"check", "--repo", root}
				if jsonMode {
					args = append(args, "--json")
				}
				run := func() (int, string, string) {
					var out, err bytes.Buffer
					code := Run(args, strings.NewReader(""), &out, &err)
					return code, out.String(), err.String()
				}

				// Taken before any run, so a write without a session id is caught too.
				before := userDataSnapshot(t, home)
				code, out, errOut := run()
				if got := userDataSnapshot(t, home); strings.Join(got, "\n") != strings.Join(before, "\n") {
					t.Fatalf("check wrote under the user data folder:\nbefore %v\nafter  %v", before, got)
				}
				t.Setenv("CLAUDE_CODE_SESSION_ID", "session literal $(no-shell)")
				c, o, e := run()
				if c != code || o != out || e != errOut {
					t.Fatal("a session id changed the output or exit code")
				}
				if got := userDataSnapshot(t, home); strings.Join(got, "\n") != strings.Join(before, "\n") {
					t.Fatalf("check wrote under the user data folder:\nbefore %v\nafter  %v", before, got)
				}
				if _, e := os.Stat(filepath.Join(userData, "sessions.jsonl")); !os.IsNotExist(e) {
					t.Fatal("sessions.jsonl exists", e)
				}
				if bad && code != 4 || !bad && code != 0 {
					t.Fatal(code, out, errOut)
				}
			})
		}
	}
}
