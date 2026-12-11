//go:build windows

package cli

import (
	"strings"
	"testing"
)

// The app gets the user's default environment, as from File Explorer: the shell's own variables stay behind.
func TestUserEnvironmentIsTheDefaultBlockOnWindows(t *testing.T) {
	t.Setenv("DOAN_TEST_SHELL_ONLY", "1")
	env, err := userEnvironment()
	if err != nil {
		t.Fatal(err)
	}
	has := func(name string) bool {
		for _, kv := range env {
			if key, _, ok := strings.Cut(kv, "="); ok && strings.EqualFold(key, name) {
				return true
			}
		}
		return false
	}
	for _, name := range []string{"SystemRoot", "USERPROFILE"} {
		if !has(name) {
			t.Errorf("%s is missing", name)
		}
	}
	if has("DOAN_TEST_SHELL_ONLY") {
		t.Error("a variable set only in this process reached the app")
	}
}
