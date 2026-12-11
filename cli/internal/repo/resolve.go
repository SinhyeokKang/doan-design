package repo

import (
	"errors"
	"os"
	"path/filepath"
	"strings"
	"syscall"
	"unicode"

	"golang.org/x/text/unicode/norm"
)

type State string

const (
	Inside   State = "inside"
	Missing  State = "missing"
	Outside  State = "outside"
	Unmapped State = "unmapped"
)

func outside(rel string) bool {
	return rel == ".." || strings.HasPrefix(rel, ".."+string(filepath.Separator))
}

// Resolve resolves p once; a command resolving many paths uses one Resolver.
// Unexpected filesystem errors stay distinct from missing paths.
func Resolve(root, base, p string) (State, string, error) {
	return NewResolver(root).Resolve(base, p)
}

// Resolver resolves paths under one root for one command, reading each real directory at most once for its on-disk
// spellings. A file created after its directory was read is Missing for that Resolver.
type Resolver struct {
	root     string
	realRoot string
	rootInfo os.FileInfo
	spelling spelling
	config   Config // only its sources, which decide the virtual namespace
	sources  map[string]*SourceInfo
}

// NewSourceResolver resolves the virtual paths of sources, as ReadSources returns them, in their own roots.
func NewSourceResolver(root string, sources []*SourceInfo) *Resolver {
	r := NewResolver(root)
	r.sources = map[string]*SourceInfo{}
	for _, source := range sources {
		r.config.Sources = append(r.config.Sources, Source{Name: source.Name, Remote: source.Remote})
		r.sources[source.Name] = source
	}
	return r
}

// owner returns the source whose virtual root holds the resolved identity real.
func (r *Resolver) owner(real string) *SourceInfo {
	if source, ok := r.config.sourceFor(real); ok {
		return r.sources[source.Name]
	}
	return nil
}

// FileLocation translates a previously resolved virtual identity for filesystem reads.
func (r *Resolver) FileLocation(real string) (string, string) {
	if source := r.owner(real); source != nil && source.State == "mapped" {
		return source.Path, strings.TrimPrefix(real, source.Prefix())
	}
	return r.root, real
}

func (r *Resolver) FilePath(real string) string {
	root, rel := r.FileLocation(real)
	return filepath.Join(root, filepath.FromSlash(rel))
}

// IsSourcePath reports whether p is in this resolver's virtual source namespace.
func (r *Resolver) IsSourcePath(p string) bool {
	return r.config.IsSourcePath(p)
}

func (r *Resolver) SourceScope() []string {
	paths := []string{}
	for _, source := range r.config.Sources {
		if info := r.sources[source.Name]; info.State == "mapped" {
			for _, p := range info.Scope {
				paths = append(paths, info.Prefix()+p)
			}
		}
	}
	return paths
}

func NewResolver(root string) *Resolver {
	return NewResolverWith(root, os.ReadDir)
}

// NewResolverWith is NewResolver with the directory read replaced, so tests
// can count reads.
func NewResolverWith(root string, readDir func(string) ([]os.DirEntry, error)) *Resolver {
	return &Resolver{root: root, spelling: spelling{readDir: readDir, dirs: map[string]dirIndex{}}}
}

// Resolve compares lexically before resolving any link, the root's included,
// so a path outside the root is Outside even when links cannot be resolved.
func (r *Resolver) Resolve(base, p string) (State, string, error) {
	if filepath.IsAbs(p) {
		return Outside, "", nil
	}
	absoluteRoot, err := filepath.Abs(r.root)
	if err != nil {
		return "", "", err
	}
	if !filepath.IsAbs(base) {
		base = filepath.Join(absoluteRoot, base)
	}
	candidate := filepath.Join(base, p)
	rel, err := filepath.Rel(absoluteRoot, candidate)
	if err != nil {
		return "", "", err
	}
	if outside(rel) {
		return Outside, "", nil
	}
	if len(r.sources) > 0 {
		baseRel, err := filepath.Rel(absoluteRoot, base)
		if err != nil {
			return "", "", err
		}
		written := filepath.ToSlash(rel)
		// A relative reference from a source file stays in that source.
		if from := r.owner(filepath.ToSlash(baseRel) + "/x"); from != nil && !strings.HasPrefix(written, from.Prefix()) {
			return Outside, "", nil
		}
		if r.config.IsSourcePath(p) {
			if _, _, _, ok := ParseVirtualSourcePath(p); !ok {
				return Outside, "", nil
			}
		}
		if r.config.IsSourcePath(written) {
			if emptySegment(filepath.ToSlash(p)) {
				return Outside, "", nil
			}
			source := r.owner(written)
			if _, _, rel, _ := ParseVirtualSourcePath(written); source == nil || rel == "" {
				return Outside, "", nil
			}
			if source.State != "mapped" {
				return Unmapped, written, nil
			}
			if source.resolver == nil {
				source.resolver = NewResolverWith(source.Path, r.spelling.readDir)
			}
			return source.resolver.resolveSourcePath(written, source.Prefix())
		}
	}
	resolved, err := filepath.EvalSymlinks(candidate)
	if err != nil {
		if IsMissingPath(err) {
			return Missing, "", nil
		}
		return "", "", err
	}
	if r.realRoot == "" {
		if r.realRoot, err = filepath.EvalSymlinks(absoluteRoot); err != nil {
			return "", "", err
		}
	}
	rel, err = filepath.Rel(r.realRoot, resolved)
	if err != nil {
		return "", "", err
	}
	if outside(rel) {
		// EvalSymlinks keeps a link target's own spelling, which may name the root in another letter
		// case or Unicode form (InsideRelative compares disk spellings for the same reason).
		if rel, err = r.rootAlias(resolved); err != nil {
			return "", "", err
		}
		if rel == "" {
			return Outside, "", nil
		}
	}
	rel, err = r.spelling.spell(r.realRoot, rel)
	if err != nil {
		if IsMissingPath(err) {
			return Missing, "", nil
		}
		return "", "", err
	}
	// The identity would name a source's file, so FileLocation would read the source instead of this one.
	if r.config.IsSourcePath(filepath.ToSlash(rel)) {
		return Outside, "", nil
	}
	return Inside, filepath.ToSlash(rel), nil
}

// ResolveURL resolves a reference from a canvas or stylesheet. Unlike a config path, a source URL ending in an empty
// segment is outside: the app's server refuses it, so check and export must not accept it after cleaning.
func (r *Resolver) ResolveURL(base, p string) (State, string, error) {
	if len(r.sources) > 0 && strings.HasSuffix(p, "/") && !filepath.IsAbs(p) {
		absoluteRoot, err := filepath.Abs(r.root)
		if err != nil {
			return "", "", err
		}
		if !filepath.IsAbs(base) {
			base = filepath.Join(absoluteRoot, base)
		}
		if rel, err := filepath.Rel(absoluteRoot, filepath.Join(base, p)); err == nil && r.config.IsSourcePath(filepath.ToSlash(rel)) {
			return Outside, "", nil
		}
	}
	return r.Resolve(base, p)
}

// rootAlias returns resolved relative to the root when its leading segments name the root in another spelling, else "". It
// compares file identity, so it reads no directory outside the repo and a sibling such as repo beside Repo stays outside.
func (r *Resolver) rootAlias(resolved string) (string, error) {
	if r.rootInfo == nil {
		info, err := os.Stat(r.realRoot)
		if err != nil {
			return "", err
		}
		r.rootInfo = info
	}
	depth := len(strings.Split(r.realRoot, string(filepath.Separator)))
	parts := strings.Split(resolved, string(filepath.Separator))
	if len(parts) < depth {
		return "", nil
	}
	info, err := os.Stat(strings.Join(parts[:depth], string(filepath.Separator)))
	if err != nil || !os.SameFile(info, r.rootInfo) {
		return "", nil
	}
	return filepath.Join(append([]string{"."}, parts[depth:]...)...), nil
}

// IsMissingPath identifies unusable input paths without hiding permission or I/O failures.
func IsMissingPath(err error) bool {
	if os.IsNotExist(err) {
		return true
	}
	for _, code := range append([]error{syscall.ENOENT, syscall.ENOTDIR, syscall.EINVAL, syscall.ENAMETOOLONG, syscall.ELOOP}, platformMissing...) {
		if errors.Is(err, code) {
			return true
		}
	}
	// filepath.EvalSymlinks reports its own traversal limit without wrapping ELOOP.
	return err.Error() == "EvalSymlinks: too many links"
}

func diskSpelling(root, rel string) (string, error) {
	return spelling{readDir: os.ReadDir, dirs: map[string]dirIndex{}}.spell(root, rel)
}

// spelling keeps one index per real directory the walk reads, never per lexical path, since a changed link can make
// one lexical path name another directory; Lstat still decides identity at each lookup.
type spelling struct {
	readDir func(string) ([]os.DirEntry, error)
	dirs    map[string]dirIndex
}

// spell walks rel, a path below root with no links left in it, and returns it
// with each segment as the directory lists it.
func (s spelling) spell(root, rel string) (string, error) {
	if rel == "." {
		return rel, nil
	}
	parts := strings.Split(rel, string(filepath.Separator))
	dir := root
	for i, part := range parts {
		index, ok := s.dirs[dir]
		if !ok {
			entries, err := s.readDir(dir)
			if err != nil {
				return "", err
			}
			names := make([]string, len(entries))
			for j, entry := range entries {
				names[j] = entry.Name()
			}
			index = indexNames(names)
			s.dirs[dir] = index
		}
		exact, aliases := index.match(part)
		name := ""
		if exact {
			name = part
		} else {
			// Let the filesystem decide which case or Unicode spellings are aliases.
			// Lstat keeps a symlink distinct from its target and other links to it.
			requested, err := os.Lstat(filepath.Join(dir, part))
			if err != nil {
				return "", err
			}
			for _, alias := range aliases {
				info, err := os.Lstat(filepath.Join(dir, alias))
				if err != nil {
					return "", err
				}
				if os.SameFile(requested, info) {
					name = alias
					break
				}
			}
		}
		if name == "" {
			return "", &os.PathError{Op: "readdir", Path: filepath.Join(dir, part), Err: os.ErrNotExist}
		}
		parts[i] = name
		dir = filepath.Join(dir, name)
	}
	return filepath.Join(parts...), nil
}

// dirIndex holds one directory's names: the exact names, and the names under
// a key that every pair strings.EqualFold matches after NFC shares.
type dirIndex struct {
	exact  map[string]bool
	folded map[string][]string // in the order given
}

func indexNames(names []string) dirIndex {
	index := dirIndex{exact: make(map[string]bool, len(names)), folded: map[string][]string{}}
	for _, name := range names {
		index.exact[name] = true
		key := foldKey(name)
		index.folded[key] = append(index.folded[key], name)
	}
	return index
}

// match reports whether part is a name in the directory and, when it is not,
// the names equal to it under NFC and simple case folding, in directory order.
func (x dirIndex) match(part string) (bool, []string) {
	if x.exact[part] {
		return true, nil
	}
	normalized := norm.NFC.String(part)
	var aliases []string
	for _, name := range x.folded[foldKey(part)] {
		if strings.EqualFold(norm.NFC.String(name), normalized) {
			aliases = append(aliases, name)
		}
	}
	return false, aliases
}

// foldKey maps each rune to the smallest rune of its unicode.SimpleFold orbit, as strings.EqualFold compares (ß and ẞ
// share a key, ß and "ss" do not). Invalid bytes decode to U+FFFD on both sides, as in EqualFold.
func foldKey(name string) string {
	var b strings.Builder
	for _, r := range norm.NFC.String(name) {
		least := r
		for f := unicode.SimpleFold(r); f != r; f = unicode.SimpleFold(f) {
			if f < least {
				least = f
			}
		}
		b.WriteRune(least)
	}
	return b.String()
}
