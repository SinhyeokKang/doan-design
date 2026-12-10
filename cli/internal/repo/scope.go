package repo

import (
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
)

// Scope is the one serving-scope computation shared by `doan ls` (which the app serves from) and `doan check`
// (css_not_served), so the two cannot disagree. Entries are real repo-relative paths in on-disk spelling.
func Scope(root string, config Config) ([]string, error) {
	metadataState, metadataRoot, err := Resolve(root, root, ".doan")
	if err != nil {
		return nil, err
	}
	seen := map[string]bool{}
	scope := []string{}
	add := func(p string) {
		// The config schema rejects only a literal ".", so a symlink such as
		// `doan -> .` would otherwise put the whole repo (`.env`, sources) in scope.
		if p == "." || protectedMetadata(p, metadataState, metadataRoot) || Withheld(p) || seen[p] {
			return
		}
		seen[p] = true
		scope = append(scope, p)
	}
	defaults, err := defaultServeDirs(root)
	if err != nil {
		return nil, err
	}
	for _, p := range append(defaults, config.Serve...) {
		if config.IsSourcePath(p) {
			continue
		}
		// `doan check` reports an entry withheld by its written name too
		// (`serve_withheld`), so a link named `.env-docs` stays out whatever it points to.
		if Withheld(filepath.ToSlash(filepath.Clean(p))) {
			continue
		}
		state, real, err := Resolve(root, root, p)
		if err != nil {
			return nil, err
		}
		if state == Inside {
			add(real)
		}
	}
	if config.TokenCSS != "" && !config.IsSourcePath(config.TokenCSS) {
		state, real, err := Resolve(root, root, config.TokenCSS)
		if err != nil {
			return nil, err
		}
		if state == Inside {
			info, err := os.Stat(filepath.Join(root, real))
			if err != nil {
				return nil, err
			}
			if info.Mode().IsRegular() {
				add(real)
			}
		}
	}
	sort.Strings(scope)
	return scope, nil
}

func protectedMetadata(p string, metadataState State, metadataRoot string) bool {
	protected := MetadataPath(p)
	if metadataState == Inside {
		if metadataRoot == "." {
			protected = protected || MetadataPath(".doan/"+p)
		}
		if p == metadataRoot || strings.HasPrefix(metadataRoot, p+"/") {
			protected = true
		}
		if strings.HasPrefix(p, metadataRoot+"/") {
			protected = protected || MetadataPath(".doan"+strings.TrimPrefix(p, metadataRoot))
		}
	}
	return protected
}

// defaultServeDirs returns the default directories served without configuration, skipping a linked one (or all under
// a linked .doan): its real target, such as source code, must be configured explicitly.
func defaultServeDirs(root string) ([]string, error) {
	dirs := []string{}
	linked := func(p string) (bool, error) {
		info, err := os.Lstat(filepath.Join(root, p))
		if err != nil {
			if IsMissingPath(err) {
				return false, nil
			}
			return false, err
		}
		return info.Mode()&os.ModeSymlink != 0, nil
	}
	if l, err := linked(".doan"); err != nil || l {
		return dirs, err
	}
	for _, p := range []string{".doan/canvases", ".doan/ds", ".doan/assets"} {
		l, err := linked(p)
		if err != nil {
			return nil, err
		}
		if !l {
			dirs = append(dirs, p)
		}
	}
	return dirs, nil
}

// Withheld reports whether any segment is .git or starts with .env, ignoring ASCII case as the volume usually does: never
// served, whatever .doan/config.json lists (ARCHITECTURE §3 'Never served').
func Withheld(p string) bool { return withheldOn(p, windowsNames) }

// windowsShortName is the shape of an 8.3 short name (GIT~1, ENV~1.LOC); icon~2x.png is not one.
var windowsShortName = regexp.MustCompile(`(?i)^[^.~]{1,6}~\d{1,6}(\.[^.]{1,3})?$`)

// withheldOn is Withheld for one platform. On Windows a segment the file system reads as another name is withheld
// too, failing closed: an alternate data stream (':'), a trailing dot or space, or an 8.3 short name.
// p is a repo-relative path only: an absolute Windows path would be withheld by its drive's ':'.
func withheldOn(p string, windows bool) bool {
	for _, segment := range strings.Split(p, "/") {
		// "." and ".." can reach here from cleaned config paths; they are no other name.
		if windows && segment != "." && segment != ".." && (strings.Contains(segment, ":") || strings.HasSuffix(segment, ".") || strings.HasSuffix(segment, " ") ||
			windowsShortName.MatchString(segment)) {
			return true
		}
		segment = asciiLower(segment)
		if segment == ".git" || strings.HasPrefix(segment, ".env") {
			return true
		}
	}
	return false
}

// Served reports whether repo-relative real path p is equal to or under a Scope entry, by path segment, and not Withheld.
// doan check (css_not_served) and export judge serving with it.
func Served(p string, scope []string) bool {
	if Withheld(p) {
		return false
	}
	for _, s := range scope {
		if p == s || strings.HasPrefix(p, s+"/") {
			return true
		}
	}
	return false
}

// MetadataPath keeps project settings and other .doan/ metadata out of the serving scope.
func MetadataPath(p string) bool {
	return (p == ".doan" || strings.HasPrefix(p, ".doan/")) &&
		!(p == ".doan/canvases" || strings.HasPrefix(p, ".doan/canvases/") ||
			p == ".doan/ds" || strings.HasPrefix(p, ".doan/ds/") ||
			p == ".doan/assets" || strings.HasPrefix(p, ".doan/assets/"))
}

// asciiLower folds A-Z only. strings.ToLower maps U+0130 to i where JavaScript's toLowerCase does not, and the app's
// copies of these rules must agree with Go.
func asciiLower(s string) string {
	return strings.Map(func(r rune) rune {
		if r >= 'A' && r <= 'Z' {
			return r + 'a' - 'A'
		}
		return r
	}, s)
}
