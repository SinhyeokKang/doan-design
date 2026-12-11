package thumbnail

import "testing"

// The app resolves the same table in TypeScript; keep the case names in step with it.
func TestResolveRoot(t *testing.T) {
	const own, main = "/work/linked/app", "/work/main/app"
	for _, tt := range []struct {
		name      string
		facts     RootFacts
		root, why string
	}{
		{"no Git uses its own root", RootFacts{Root: own}, own, ""},
		{"no Git ignores a stale main", RootFacts{Root: own, Main: main, MainExists: true, MainSetUp: true}, own, ""},
		{"main checkout itself", RootFacts{Root: main, Git: true, Main: main, MainExists: true, MainSetUp: true}, main, ""},
		{"other worktree uses the main checkout", RootFacts{Root: own, Git: true, Main: main, MainExists: true, MainSetUp: true}, main, ""},
		{"Doan root in a subfolder uses the main checkout's same subfolder", RootFacts{Root: "/work/linked/apps/doan", Git: true, Main: "/work/main/apps/doan", MainExists: true, MainSetUp: true}, "/work/main/apps/doan", ""},
		{"main empty", RootFacts{Root: own, Git: true}, "", MainEmpty},
		{"main missing", RootFacts{Root: own, Git: true, Main: main, MainSetUp: true}, "", MainMissing},
		{"main not set up", RootFacts{Root: own, Git: true, Main: main, MainExists: true}, "", MainNotSetUp},
		{"main checkout itself not set up", RootFacts{Root: main, Git: true, Main: main, MainExists: true}, "", MainNotSetUp},
	} {
		t.Run(tt.name, func(t *testing.T) {
			root, why := ResolveRoot(tt.facts)
			if root != tt.root || why != tt.why {
				t.Fatalf("got %q %q, want %q %q", root, why, tt.root, tt.why)
			}
		})
	}
}
