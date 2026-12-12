// Package thumbnail makes and stores the project image, .doan/thumbnail.png, that every worktree of a project shares.
package thumbnail

import (
	"os"
	"path/filepath"
	"strings"

	"github.com/SinhyeokKang/doan-design/cli/internal/repo"
)

// Reasons the shared thumbnail root is unavailable.
const (
	// Git names no main checkout: a bare repository, or Git metadata that cannot be read.
	MainEmpty = "main_empty"
	// The main checkout was deleted or moved, so this linked worktree's Git link points nowhere.
	MainMissing = "main_missing"
	// The main checkout exists but has no .doan/config.json at this root's place in the repository.
	MainNotSetUp = "main_not_set_up"
)

type RootFacts struct {
	// Root is the Doan root the command runs in.
	Root string
	// Git is false only for a folder in no Git repository.
	Git bool
	// Main is the main checkout's path at Root's place in the repository, whether or not that path exists.
	Main string
	// MainExists says the main checkout itself exists; MainSetUp that Main holds a Doan config.
	MainExists bool
	MainSetUp  bool
}

// ResolveRoot names the Doan root whose .doan/thumbnail.png the project shows, or why there is none.
func ResolveRoot(f RootFacts) (root, reason string) {
	switch {
	case !f.Git:
		return f.Root, ""
	case f.Main == "":
		return "", MainEmpty
	case !f.MainExists:
		return "", MainMissing
	case !f.MainSetUp:
		return "", MainNotSetUp
	}
	return f.Main, ""
}

// FindRoot reads the facts for root from disk; main is the main checkout's path at root's place, when known.
func FindRoot(root, home string) (shared, reason, main string) {
	facts := RootFacts{Root: root, Git: repo.ReadStorage(root, home).Reason != "not_git"}
	if facts.Git {
		if git := repo.ReadGit(root, home); git != nil {
			// git.Main is set only when the path exists, so a main checkout without this folder is found here.
			if tree, own := repo.OwnCheckout(root, home); own {
				facts.Main, facts.MainExists = filepath.Join(tree, filepath.FromSlash(git.Rel)), true
			} else if checkout := filepath.Dir(git.Common); sameDirectory(filepath.Join(checkout, ".git"), git.Common) {
				facts.Main, facts.MainExists = filepath.Join(checkout, filepath.FromSlash(git.Rel)), true
			}
		} else {
			facts.Main = brokenWorktreeMain(root)
		}
	}
	if facts.MainExists {
		config, err := os.Stat(filepath.Join(facts.Main, ".doan", "config.json"))
		facts.MainSetUp = err == nil && config.Mode().IsRegular()
	}
	shared, reason = ResolveRoot(facts)
	return shared, reason, facts.Main
}

func sameDirectory(a, b string) bool {
	ai, err := os.Stat(a)
	if err != nil || !ai.IsDir() {
		return false
	}
	bi, err := os.Stat(b)
	return err == nil && os.SameFile(ai, bi)
}

// brokenWorktreeMain names where a linked worktree's main checkout was, when the worktree's .git file links to a Git
// directory that no longer exists and the main checkout is gone too; otherwise "". Git keeps a linked worktree's
// metadata at <main>/.git/worktrees/<name>.
func brokenWorktreeMain(root string) string {
	for tree := root; ; tree = filepath.Dir(tree) {
		marker := filepath.Join(tree, ".git")
		info, err := os.Lstat(marker)
		if err == nil {
			if !info.Mode().IsRegular() || info.Size() > 4096 {
				return ""
			}
			data, err := os.ReadFile(marker)
			target, ok := strings.CutPrefix(strings.TrimSpace(string(data)), "gitdir:")
			if err != nil || !ok {
				return ""
			}
			target = strings.TrimSpace(target)
			if !filepath.IsAbs(target) {
				target = filepath.Join(tree, target)
			}
			if _, err := os.Stat(target); !os.IsNotExist(err) {
				return ""
			}
			worktrees := filepath.Dir(filepath.Clean(target))
			common := filepath.Dir(worktrees)
			if filepath.Base(worktrees) != "worktrees" || filepath.Base(common) != ".git" {
				return ""
			}
			// A pruned link whose main checkout still exists is unreadable metadata, not a missing main checkout.
			if _, err := os.Lstat(filepath.Dir(common)); !os.IsNotExist(err) {
				return ""
			}
			rel, err := filepath.Rel(tree, root)
			if err != nil {
				return ""
			}
			return filepath.Join(filepath.Dir(common), rel)
		}
		if !os.IsNotExist(err) || filepath.Dir(tree) == tree {
			return ""
		}
	}
}
