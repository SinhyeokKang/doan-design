//go:build windows

package cli

import "testing"

// The shared Windows cases, which the app's deep link test reads too: canvasLink sends the stored C:\… root as C:/….
func TestCanvasLinkWindowsFixtures(t *testing.T) { canvasLinkFixtures(t, "win32") }
