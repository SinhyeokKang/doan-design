//go:build windows

package cli

import "testing"

// The window's folder sheet and a shell both give drive paths; the request carries the backslash spelling the app-socket
// schema accepts, whichever separator was typed.
func TestOnboardingRequestTakesWindowsDrivePaths(t *testing.T) {
	cases := []struct {
		name string
		f    Flags
		key  string
		want string
	}{
		{"project inspect", Flags{Session: "s1", Request: "r1", Path: `C:\doan-f\asciitest`, Given: map[string]bool{"session": true, "request": true, "path": true}}, "path", `C:\doan-f\asciitest`},
		{"project inspect", Flags{Session: "s1", Request: "r1", Path: `C:\Users\홍길동\My Project`, Given: map[string]bool{"session": true, "request": true, "path": true}}, "path", `C:\Users\홍길동\My Project`},
		{"project inspect", Flags{Session: "s1", Request: "r1", Path: `c:/doan-f/asciitest`, Given: map[string]bool{"session": true, "request": true, "path": true}}, "path", `c:\doan-f\asciitest`},
		{"project inspect", Flags{Session: "s1", Request: "r1", URL: "https://github.com/acme/app", Destination: `C:\doan-f\projects\clone-test`, Given: map[string]bool{"session": true, "request": true, "url": true, "destination": true}}, "destination", `C:\doan-f\projects\clone-test`},
		{"project select", Flags{Session: "s1", Request: "r1", Inspection: "i1", Path: `D:\work\app`, Given: map[string]bool{"session": true, "request": true, "inspection": true, "path": true}}, "path", `D:\work\app`},
		{"project clone", Flags{Session: "s1", Request: "r1", Inspection: "i1", Destination: `C:/doan-f/clone`, Given: map[string]bool{"session": true, "request": true, "inspection": true, "destination": true}}, "destination", `C:\doan-f\clone`},
	}
	for _, c := range cases {
		request, failure := onboardingRequest(c.name, onboardingCommands[c.name], c.f)
		if failure != nil {
			t.Fatalf("%s %s: %v", c.name, c.want, failure)
		}
		if got := request[c.key]; got != c.want {
			t.Fatalf("%s: %s = %v, want %s", c.name, c.key, got, c.want)
		}
	}
}

func TestOnboardingRequestRefusesWindowsPathsTheAppCannotUse(t *testing.T) {
	for _, path := range []string{`\\srv\share\app`, `//srv/share/app`, `\\?\C:\app`, `C:app`, `doan-f\app`} {
		f := Flags{Session: "s1", Request: "r1", Path: path, Given: map[string]bool{"session": true, "request": true, "path": true}}
		if _, failure := onboardingRequest("project inspect", onboardingCommands["project inspect"], f); failure == nil {
			t.Fatalf("%s was accepted", path)
		}
	}
}
