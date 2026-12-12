package thumbnail

import (
	"os"
	"os/exec"
	"path/filepath"
	"testing"
)

// The app resolves the same table in TypeScript; keep the case names in step with it. Main is the main checkout's
// path at the root's place in the repository, whether or not it exists; MainExists says the main checkout itself exists.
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
		{"main empty: Git names no main checkout", RootFacts{Root: own, Git: true}, "", MainEmpty},
		{"main missing: the main checkout was deleted or moved", RootFacts{Root: own, Git: true, Main: main}, "", MainMissing},
		{"main not set up: no Doan root at the same place in the main checkout", RootFacts{Root: own, Git: true, Main: main, MainExists: true}, "", MainNotSetUp},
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

// realWorktrees makes a main checkout with one commit and a linked worktree, both by Git itself, and sets up the
// linked worktree's Doan root at rel.
func realWorktrees(t *testing.T, rel string) (home, main, linked string) {
	t.Helper()
	git, err := exec.LookPath("git")
	if err != nil {
		t.Skip("git is unavailable")
	}
	base, err := filepath.EvalSymlinks(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	home, main, linked = filepath.Join(base, "home"), filepath.Join(base, "main"), filepath.Join(base, "linked")
	if err := os.Mkdir(home, 0755); err != nil {
		t.Fatal(err)
	}
	run := func(args ...string) {
		t.Helper()
		cmd := exec.Command(git, args...)
		cmd.Env = []string{"HOME=" + home, "PATH=" + os.Getenv("PATH"), "GIT_CONFIG_NOSYSTEM=1", "GIT_CONFIG_GLOBAL=" + filepath.Join(home, ".gitconfig")}
		if out, err := cmd.CombinedOutput(); err != nil {
			t.Fatalf("git %v: %v: %s", args, err, out)
		}
	}
	run("init", "-b", "main", main)
	run("-C", main, "-c", "user.name=Test", "-c", "user.email=test@example.invalid", "-c", "commit.gpgsign=false", "commit", "--allow-empty", "-m", "fixture")
	run("-C", main, "worktree", "add", "-b", "topic", linked)
	setUp(t, filepath.Join(linked, rel))
	return home, main, linked
}

func setUp(t *testing.T, root string) {
	t.Helper()
	if err := os.MkdirAll(filepath.Join(root, ".doan"), 0755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(root, ".doan/config.json"), []byte(`{"v":1}`), 0644); err != nil {
		t.Fatal(err)
	}
}

func TestFindRootRealWorktrees(t *testing.T) {
	t.Run("other worktree uses the main checkout", func(t *testing.T) {
		home, main, linked := realWorktrees(t, "apps/doan")
		setUp(t, filepath.Join(main, "apps/doan"))
		if root, why, _ := FindRoot(filepath.Join(linked, "apps/doan"), home); root != filepath.Join(main, "apps/doan") || why != "" {
			t.Fatal(root, why)
		}
	})
	t.Run("main not set up: the main checkout has no such folder", func(t *testing.T) {
		home, _, linked := realWorktrees(t, "apps/doan")
		if root, why, _ := FindRoot(filepath.Join(linked, "apps/doan"), home); root != "" || why != MainNotSetUp {
			t.Fatal(root, why)
		}
	})
	t.Run("main not set up: the folder has no Doan config", func(t *testing.T) {
		home, main, linked := realWorktrees(t, "apps/doan")
		if err := os.MkdirAll(filepath.Join(main, "apps/doan"), 0755); err != nil {
			t.Fatal(err)
		}
		if root, why, _ := FindRoot(filepath.Join(linked, "apps/doan"), home); root != "" || why != MainNotSetUp {
			t.Fatal(root, why)
		}
	})
	for _, change := range []string{"deleted", "moved"} {
		t.Run("main missing: the main checkout was "+change, func(t *testing.T) {
			home, main, linked := realWorktrees(t, ".")
			var err error
			if change == "deleted" {
				err = os.RemoveAll(main)
			} else {
				err = os.Rename(main, main+"-moved")
			}
			if err != nil {
				t.Fatal(err)
			}
			if root, why, _ := FindRoot(linked, home); root != "" || why != MainMissing {
				t.Fatal(root, why)
			}
		})
	}
	t.Run("main empty: a pruned link whose main checkout still exists", func(t *testing.T) {
		home, main, linked := realWorktrees(t, ".")
		setUp(t, main)
		if err := os.RemoveAll(filepath.Join(main, ".git", "worktrees", filepath.Base(linked))); err != nil {
			t.Fatal(err)
		}
		if root, why, _ := FindRoot(linked, home); root != "" || why != MainEmpty {
			t.Fatal(root, why)
		}
	})
	t.Run("a submodule is its own main checkout", func(t *testing.T) {
		home, base, git := isolatedGit(t)
		sub, super := filepath.Join(base, "sub"), filepath.Join(base, "super")
		git("init", "-b", "main", sub)
		git("-C", sub, "commit", "--allow-empty", "-m", "fixture")
		git("init", "-b", "main", super)
		git("-C", super, "-c", "protocol.file.allow=always", "submodule", "add", sub, "x")
		root := filepath.Join(super, "x")
		setUp(t, root)
		if got, why, _ := FindRoot(root, home); got != root || why != "" {
			t.Fatal(got, why)
		}
	})
	t.Run("a separate Git directory checkout is its own main checkout", func(t *testing.T) {
		home, base, git := isolatedGit(t)
		work := filepath.Join(base, "work")
		git("init", "-b", "main", "--separate-git-dir", filepath.Join(base, "store"), work)
		setUp(t, work)
		if got, why, _ := FindRoot(work, home); got != work || why != "" {
			t.Fatal(got, why)
		}
	})
	t.Run("main empty: a bare repository has no main checkout", func(t *testing.T) {
		git, err := exec.LookPath("git")
		if err != nil {
			t.Skip("git is unavailable")
		}
		base, err := filepath.EvalSymlinks(t.TempDir())
		if err != nil {
			t.Fatal(err)
		}
		home, bare, linked := filepath.Join(base, "home"), filepath.Join(base, "repo.git"), filepath.Join(base, "linked")
		os.Mkdir(home, 0755)
		env := []string{"HOME=" + home, "PATH=" + os.Getenv("PATH"), "GIT_CONFIG_NOSYSTEM=1", "GIT_CONFIG_GLOBAL=" + filepath.Join(home, ".gitconfig")}
		for _, args := range [][]string{
			{"init", "--bare", "-b", "main", bare},
			{"-C", bare, "worktree", "add", "--orphan", "-b", "topic", linked},
		} {
			cmd := exec.Command(git, args...)
			cmd.Env = env
			if out, err := cmd.CombinedOutput(); err != nil {
				t.Skip("git cannot make the fixture:", err, string(out))
			}
		}
		setUp(t, linked)
		if root, why, _ := FindRoot(linked, home); root != "" || why != MainEmpty {
			t.Fatal(root, why)
		}
	})
}

// isolatedGit gives a temporary folder and a git runner that reads no user or system configuration.
func isolatedGit(t *testing.T) (home, base string, run func(args ...string)) {
	t.Helper()
	git, err := exec.LookPath("git")
	if err != nil {
		t.Skip("git is unavailable")
	}
	base, err = filepath.EvalSymlinks(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	home = filepath.Join(base, "home")
	if err := os.Mkdir(home, 0755); err != nil {
		t.Fatal(err)
	}
	return home, base, func(args ...string) {
		t.Helper()
		cmd := exec.Command(git, append([]string{"-c", "user.name=Test", "-c", "user.email=test@example.invalid", "-c", "commit.gpgsign=false"}, args...)...)
		cmd.Env = []string{"HOME=" + home, "PATH=" + os.Getenv("PATH"), "GIT_CONFIG_NOSYSTEM=1", "GIT_CONFIG_GLOBAL=" + filepath.Join(home, ".gitconfig")}
		if out, err := cmd.CombinedOutput(); err != nil {
			t.Fatalf("git %v: %v: %s", args, err, out)
		}
	}
}
