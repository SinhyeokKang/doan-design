// Package thumbnail makes and stores the project image, .doan/thumbnail.png, that every worktree of a project shares.
package thumbnail

import (
	"os"
	"path/filepath"

	"github.com/SinhyeokKang/doan-design/cli/internal/repo"
)

// Reasons the shared thumbnail root is unavailable.
const (
	// Git names no main checkout at this root's path, or its metadata cannot be read.
	MainEmpty = "main_empty"
	// The main checkout Git names no longer exists.
	MainMissing = "main_missing"
	// The main checkout has no .doan/config.json at this root's path.
	MainNotSetUp = "main_not_set_up"
)

type RootFacts struct {
	// Root is the Doan root the command runs in.
	Root string
	// Git is false only for a folder in no Git repository.
	Git bool
	// Main is git.main: the main checkout's directory at Root's path inside the repository.
	Main       string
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

// FindRoot reads the facts for root from disk; main is git.main, for the reason's message.
func FindRoot(root, home string) (shared, reason, main string) {
	facts := RootFacts{Root: root, Git: repo.ReadStorage(root, home).Reason != "not_git"}
	if facts.Git {
		if git := repo.ReadGit(root, home); git != nil {
			facts.Main = git.Main
		}
	}
	if facts.Main != "" {
		info, err := os.Stat(facts.Main)
		facts.MainExists = err == nil && info.IsDir()
		config, err := os.Stat(filepath.Join(facts.Main, ".doan", "config.json"))
		facts.MainSetUp = err == nil && config.Mode().IsRegular()
	}
	shared, reason = ResolveRoot(facts)
	return shared, reason, facts.Main
}
