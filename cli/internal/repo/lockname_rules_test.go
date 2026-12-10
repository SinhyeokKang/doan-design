package repo

import (
	"strings"
	"testing"
)

// Windows cannot lock a directory handle, so a per-user lock file stands in, named by the directory's file id: every
// path to one directory (another case, a junction) takes the same lock, as flock on the inode does.
func TestWindowsLockNameFollowsTheFileID(t *testing.T) {
	a := windowsLockName(0x1234abcd, 0x1, 0x2)
	if a != windowsLockName(0x1234abcd, 0x1, 0x2) {
		t.Fatal("one directory takes two locks")
	}
	for _, other := range []string{windowsLockName(0x1234abcd, 0x1, 0x3), windowsLockName(0x1234abcd, 0x2, 0x2), windowsLockName(0x99, 0x1, 0x2)} {
		if other == a {
			t.Fatalf("two directories share lock %s", a)
		}
	}
	if !strings.HasSuffix(a, ".lock") || strings.ContainsAny(a, `\/:`) {
		t.Fatalf("lock name %q is not a plain file name", a)
	}
}
