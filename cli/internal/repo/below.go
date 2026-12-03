package repo

import (
	"errors"
	"io/fs"
	"os"
	"path"
	"path/filepath"
	"slices"
	"strings"
	"time"
)

const (
	belowMaxDepth = 8
	belowMaxDirs  = 20000
	belowMaxRoots = 64
	belowTimeout  = 2 * time.Second
)

type BelowRoot struct {
	Path string `json:"path"`
	Code string `json:"code,omitempty"`
}
type belowLimits struct {
	depth, dirs, roots int
	timeout            time.Duration
}

func defaultBelowLimits() belowLimits {
	return belowLimits{belowMaxDepth, belowMaxDirs, belowMaxRoots, belowTimeout}
}

func Below(root, home string, storage StorageInfo) ([]BelowRoot, bool, string) {
	if storage.Reason == "not_git" || storage.Reason == "git_unreadable" || AtOrAboveHome(root, home) {
		return nil, false, ""
	}
	loc, err := gitLocation(root, home)
	if err != nil {
		return nil, false, ""
	}
	roots, truncated := findBelow(os.DirFS(root), defaultBelowLimits())
	for i := range roots {
		roots[i].Path = filepath.Join(root, roots[i].Path)
	}
	return roots, truncated, loc.tree
}

func belowConfig(fsys fs.FS, dir string) (code string, exists bool, err error) {
	marker := path.Join(dir, ".doan")
	info, err := fs.Lstat(fsys, marker)
	if errors.Is(err, fs.ErrNotExist) || (err == nil && !info.IsDir()) {
		return "", false, nil
	}
	if err != nil {
		return "", false, err
	}
	name := path.Join(marker, "config.json")
	info, err = fs.Lstat(fsys, name)
	if errors.Is(err, fs.ErrNotExist) {
		return "", false, nil
	}
	if err != nil {
		return "", false, err
	}
	if !info.Mode().IsRegular() {
		return "invalid_config", true, nil
	}
	data, err := fs.ReadFile(fsys, name)
	if err != nil {
		return "", false, err
	}
	_, code = ParseConfig(data)
	return code, true, nil
}

func findBelow(fsys fs.FS, limits belowLimits) ([]BelowRoot, bool) {
	type folder struct {
		name  string
		depth int
	}
	queue := []folder{{".", 0}}
	roots := []BelowRoot{}
	deadline := time.Now().Add(limits.timeout)
	cut := false
walk:
	for i := 0; i < len(queue); i++ {
		if !time.Now().Before(deadline) {
			cut = true
			break
		}
		dir := queue[i]
		if i != 0 {
			_, err := fs.Lstat(fsys, path.Join(dir.name, ".git"))
			if err == nil {
				continue
			}
			if !errors.Is(err, fs.ErrNotExist) {
				cut = true
				continue
			}
			code, exists, err := belowConfig(fsys, dir.name)
			if err != nil {
				cut = true
			}
			if exists {
				if len(roots) == limits.roots {
					cut = true
					break
				}
				roots = append(roots, BelowRoot{dir.name, code})
			}
		}
		entries, err := fs.ReadDir(fsys, dir.name)
		if err != nil {
			cut = true
		}
		for _, entry := range entries {
			if !time.Now().Before(deadline) {
				cut = true
				break walk
			}
			if !entry.IsDir() {
				continue
			}
			name := entry.Name()
			if strings.HasPrefix(name, ".") || name == "node_modules" {
				continue
			}
			if dir.depth >= limits.depth || len(queue) >= limits.dirs {
				cut = true
				continue
			}
			queue = append(queue, folder{path.Join(dir.name, name), dir.depth + 1})
		}
	}
	slices.SortFunc(roots, func(a, b BelowRoot) int { return strings.Compare(a.Path, b.Path) })
	return roots, cut
}
