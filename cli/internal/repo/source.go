package repo

import (
	"bytes"
	"encoding/json"
	"errors"
	"io"
	"os"
	"path"
	"path/filepath"
	"regexp"
	"slices"
	"sort"
	"strconv"
	"strings"
)

const SourcePrefix = ".doan/source/"
const SourcesPrefix = ".doan/sources/"
const SourceMappingLabel = ".git/info/doan-source"

// Prefix is the virtual root a canvas uses for this source's files.
func (s Source) Prefix() string {
	if s.Name == "" {
		return SourcePrefix
	}
	return SourcesPrefix + s.Name + "/"
}

type VirtualSourceKind int

const (
	VirtualNone   VirtualSourceKind = iota
	VirtualSingle                   // .doan/source/<rel>, a v2 project's one source
	VirtualNamed                    // .doan/sources/<name>/<rel>, a v3 project's sources
)

// ParseVirtualSourcePath judges the namespace before cleaning, so a parent segment cannot erase the prefix. ok is false
// for a path in a namespace with a parent or empty segment or an invalid name; rel is "" for the source root itself.
func ParseVirtualSourcePath(p string) (VirtualSourceKind, string, string, bool) {
	slashed := filepath.ToSlash(p)
	prefix, _, _ := strings.Cut(slashed+"/", "/../")
	clean := path.Clean(slashed)
	namespace := func(candidate string) VirtualSourceKind {
		for kind, root := range map[VirtualSourceKind]string{VirtualSingle: SourcePrefix, VirtualNamed: SourcesPrefix} {
			if candidate+"/" == root || strings.HasPrefix(candidate, root) {
				return kind
			}
		}
		return VirtualNone
	}
	kind := namespace(path.Clean(prefix))
	if kind == VirtualNone {
		kind = namespace(clean)
	}
	if kind == VirtualNone {
		return VirtualNone, "", "", false
	}
	if slices.Contains(strings.Split(slashed, "/"), "..") || emptySegment(slashed) {
		return kind, "", "", false
	}
	if kind == VirtualSingle {
		return kind, "", strings.TrimPrefix(strings.TrimPrefix(clean, strings.TrimSuffix(SourcePrefix, "/")), "/"), true
	}
	name, rel, _ := strings.Cut(strings.TrimPrefix(strings.TrimPrefix(clean, strings.TrimSuffix(SourcesPrefix, "/")), "/"), "/")
	if !ValidateSourceName(name) {
		return kind, "", "", false
	}
	return kind, name, rel, true
}

// emptySegment reports a "//" before the last segment; the app's server refuses such a URL, so the CLI does too.
func emptySegment(p string) bool {
	return strings.Contains(strings.TrimSuffix(p, "/"), "//")
}

var sourceName = regexp.MustCompile(`^[a-z0-9][a-z0-9._-]{0,63}$`)

// ValidateSourceName matches config.v3's name pattern.
func ValidateSourceName(name string) bool {
	return sourceName.MatchString(name)
}

// DefaultSourceName derives a name from the repository part of a normalized remote, adding -2, -3 on a collision.
func DefaultSourceName(remote string, existing []string) string {
	base := strings.TrimLeftFunc(remote[strings.LastIndex(remote, "/")+1:], func(r rune) bool {
		return !(r >= 'a' && r <= 'z' || r >= '0' && r <= '9')
	})
	base = strings.Map(func(r rune) rune {
		if r >= 'a' && r <= 'z' || r >= '0' && r <= '9' || r == '.' || r == '_' || r == '-' {
			return r
		}
		return -1
	}, base)
	if base == "" {
		base = "source"
	}
	name := base[:min(len(base), 64)]
	for n := 2; slices.Contains(existing, name); n++ {
		suffix := "-" + strconv.Itoa(n)
		name = base[:min(len(base), 64-len(suffix))] + suffix
	}
	return name
}

// SourceMapping binds a configured remote to this device's checkout.
type SourceMapping struct {
	Remote string `json:"remote"`
	Path   string `json:"path"`
}

// SourceMappingFile is the device-local mapping shared by a repository's worktrees. It is always written as v2; a v1
// file held one mapping at the top level.
type SourceMappingFile struct {
	V       int             `json:"v"`
	Sources []SourceMapping `json:"sources"`
	// unreadable keeps entries this version cannot use (another worktree's or a later Doan's) so a write keeps them.
	unreadable []json.RawMessage
}

func ParseSourceMappings(data []byte) (SourceMappingFile, error) {
	var raw struct {
		V       int               `json:"v"`
		Remote  *string           `json:"remote"`
		Path    *string           `json:"path"`
		Sources []json.RawMessage `json:"sources"`
	}
	decoder := json.NewDecoder(bytes.NewReader(data))
	decoder.DisallowUnknownFields()
	if err := decoder.Decode(&raw); err != nil {
		return SourceMappingFile{}, err
	}
	var trailing any
	if err := decoder.Decode(&trailing); err != io.EOF {
		return SourceMappingFile{}, errors.New("source mapping has trailing content")
	}
	file := SourceMappingFile{V: 2, Sources: []SourceMapping{}}
	switch {
	case raw.V == 1 && raw.Remote != nil && raw.Path != nil && raw.Sources == nil:
		mapping := SourceMapping{Remote: *raw.Remote, Path: *raw.Path}
		if !validMapping(mapping) {
			return SourceMappingFile{}, errors.New("invalid source mapping")
		}
		file.Sources = append(file.Sources, mapping)
	case raw.V == 2 && raw.Remote == nil && raw.Path == nil && raw.Sources != nil:
		for _, entry := range raw.Sources {
			var mapping SourceMapping
			decoder := json.NewDecoder(bytes.NewReader(entry))
			decoder.DisallowUnknownFields()
			if decoder.Decode(&mapping) != nil || !validMapping(mapping) || slices.ContainsFunc(file.Sources, func(m SourceMapping) bool { return m.Remote == mapping.Remote }) {
				file.unreadable = append(file.unreadable, entry)
				continue
			}
			file.Sources = append(file.Sources, mapping)
		}
	default:
		return SourceMappingFile{}, errors.New("invalid source mapping")
	}
	sortMappings(file.Sources)
	return file, nil
}

func validMapping(mapping SourceMapping) bool {
	return filepath.IsAbs(mapping.Path) && !strings.ContainsRune(mapping.Path, 0) && validRemote(mapping.Remote)
}

func FormatSourceMappings(file SourceMappingFile) ([]byte, error) {
	sources := slices.Clone(file.Sources)
	sortMappings(sources)
	entries := []json.RawMessage{}
	for _, mapping := range sources {
		entry, err := json.Marshal(mapping)
		if err != nil {
			return nil, err
		}
		entries = append(entries, entry)
	}
	data, err := json.MarshalIndent(struct {
		V       int               `json:"v"`
		Sources []json.RawMessage `json:"sources"`
	}{2, append(entries, file.unreadable...)}, "", "  ")
	if err != nil {
		return nil, err
	}
	if parsed, err := ParseSourceMappings(data); err != nil || len(parsed.Sources) != len(sources) {
		return nil, errors.New("invalid source mapping")
	}
	return append(data, '\n'), nil
}

// Upsert returns a copy with remote's mapping replaced or added; other remotes stay for worktrees that still use them.
func (f SourceMappingFile) Upsert(mapping SourceMapping) SourceMappingFile {
	next := SourceMappingFile{V: 2, Sources: slices.DeleteFunc(slices.Clone(f.Sources), func(m SourceMapping) bool { return m.Remote == mapping.Remote }), unreadable: f.unreadable}
	next.Sources = append(next.Sources, mapping)
	sortMappings(next.Sources)
	return next
}

func (f SourceMappingFile) Lookup(remote string) (SourceMapping, bool) {
	for _, mapping := range f.Sources {
		if mapping.Remote == remote {
			return mapping, true
		}
	}
	return SourceMapping{}, false
}

func sortMappings(mappings []SourceMapping) {
	slices.SortFunc(mappings, func(a, b SourceMapping) int { return strings.Compare(a.Remote, b.Remote) })
}

func validRemote(remote string) bool {
	config, err := json.Marshal(Config{V: 2, Sources: []Source{{Remote: remote}}})
	if err != nil {
		return false
	}
	_, code := ParseConfig(config)
	return code == ""
}

// Paths in these facts have already been canonicalized by the filesystem reader.
type SourceFolderFacts struct {
	Exists, GitTop bool
	Uncertain      bool
	Remotes        []string
	UserData       string
}

type SourceState struct {
	Name, Remote, State, Path string
}

// ResolveSourceStates judges each configured source from its mapping and the facts read at its canonical path. Two
// configured sources whose folders contain one another are both unavailable, as is one overlapping the Doan folder or
// userData; their paths are withheld.
func ResolveSourceStates(doanRoot string, config Config, mappings SourceMappingFile, facts map[string]SourceFolderFacts) []SourceState {
	existing := map[string]string{}
	for _, source := range config.Sources {
		if mapping, ok := mappings.Lookup(source.Remote); ok && facts[mapping.Path].Exists {
			existing[source.Remote] = mapping.Path
		}
	}
	states := make([]SourceState, 0, len(config.Sources))
	for _, source := range config.Sources {
		state := SourceState{Name: source.Name, Remote: source.Remote, State: "not_mapped"}
		mapping, ok := mappings.Lookup(source.Remote)
		if ok {
			folder := facts[mapping.Path]
			state.Path = mapping.Path
			switch {
			case !folder.Exists:
				state.State = "missing"
			case CheckSourceDisjoint(doanRoot, folder.UserData, existing, source.Remote, mapping.Path) != "":
				state.Path = ""
			case folder.Uncertain && !slices.Contains(folder.Remotes, source.Remote):
			case !folder.GitTop || !slices.Contains(folder.Remotes, source.Remote):
				state.State = "mismatch"
			default:
				state.State = "mapped"
			}
		}
		states = append(states, state)
	}
	return states
}

func pathContains(root, path string) bool {
	rel, err := filepath.Rel(root, path)
	return err == nil && !outside(rel)
}

// CheckSourceDisjoint refuses a candidate folder, already canonical, that overlaps the Doan folder ("overlap") or
// userData ("protected") or overlaps another source's folder ("source_overlap"); targetRemote's own folder is skipped.
func CheckSourceDisjoint(doanRoot, userData string, existingMappedPaths map[string]string, targetRemote, candidate string) string {
	if pathContains(doanRoot, candidate) || pathContains(candidate, doanRoot) {
		return "overlap"
	}
	if userData != "" && (pathContains(userData, candidate) || pathContains(candidate, userData)) {
		return "protected"
	}
	for remote, folder := range existingMappedPaths {
		if remote != targetRemote && (pathContains(folder, candidate) || pathContains(candidate, folder)) {
			return "source_overlap"
		}
	}
	return ""
}

func sourceFolderRefusal(doanRoot, folder string, facts SourceFolderFacts) string {
	if !facts.Exists {
		return "missing"
	}
	if !facts.GitTop {
		return "not_repository"
	}
	return CheckSourceDisjoint(doanRoot, facts.UserData, nil, "", folder)
}

// IsSourcePath reports whether p names a file of one of config's sources, in the project's virtual namespace:
// .doan/source/ for a v2 source, .doan/sources/ for v3. A malformed name there counts, so callers refuse it.
func (c Config) IsSourcePath(p string) bool {
	if len(c.Sources) == 0 {
		return false
	}
	kind, _, _, _ := ParseVirtualSourcePath(p)
	return kind != VirtualNone && kind == c.sourceKind()
}

func (c Config) sourceKind() VirtualSourceKind {
	if len(c.Sources) == 0 {
		return VirtualNone
	}
	if c.Sources[0].Name == "" {
		return VirtualSingle
	}
	return VirtualNamed
}

// sourceFor returns the configured source whose virtual root holds p, judged as IsSourcePath does.
func (c Config) sourceFor(p string) (Source, bool) {
	kind, name, _, ok := ParseVirtualSourcePath(p)
	if !ok || kind != c.sourceKind() {
		return Source{}, false
	}
	for _, source := range c.Sources {
		if source.Name == name {
			return source, true
		}
	}
	return Source{}, false
}

// resolveSourcePath resolves p, a path below prefix, inside this resolver's source root.
func (r *Resolver) resolveSourcePath(p, prefix string) (State, string, error) {
	rel := strings.TrimPrefix(filepath.ToSlash(filepath.Clean(p)), prefix)
	if r.root == "" {
		return Missing, "", nil
	}
	for _, part := range strings.Split(filepath.ToSlash(p), "/") {
		if part == ".." {
			return Outside, "", nil
		}
	}
	if Withheld(rel) || MetadataPath(rel) {
		return Outside, "", nil
	}
	state, real, err := r.Resolve(r.root, rel)
	if err != nil || state != Inside {
		return state, "", err
	}
	metadataState, metadataRoot, err := r.Resolve(r.root, ".doan")
	if err != nil {
		return "", "", err
	}
	if real == "." || Withheld(real) || protectedMetadata(real, metadataState, metadataRoot) {
		return Outside, "", nil
	}
	return Inside, prefix + real, nil
}

// sourceScope lists the serve and token CSS entries of config that name source's files, relative to its root.
func (resolver *Resolver) sourceScope(config Config, source Source) ([]string, error) {
	scope := []string{}
	seen := map[string]bool{}
	prefix := source.Prefix()
	for index, p := range append(append([]string{}, config.Serve...), config.TokenCSS) {
		if owner, ok := config.sourceFor(p); !ok || owner != source {
			continue
		}
		state, real, err := resolver.resolveSourcePath(p, prefix)
		if err != nil {
			return nil, err
		}
		if state != Inside {
			continue
		}
		rel := strings.TrimPrefix(real, prefix)
		if index == len(config.Serve) {
			info, err := os.Stat(filepath.Join(resolver.root, rel))
			if err != nil {
				return nil, err
			}
			if !info.Mode().IsRegular() {
				continue
			}
		}
		if !seen[rel] {
			scope = append(scope, rel)
			seen[rel] = true
		}
	}
	sort.Strings(scope)
	return scope, nil
}
