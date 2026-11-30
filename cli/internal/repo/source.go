package repo

import (
	"bytes"
	"encoding/json"
	"errors"
	"io"
	"os"
	"path/filepath"
	"slices"
	"sort"
	"strings"
)

const SourcePrefix = ".doan/source/"
const SourceMappingLabel = ".git/info/doan-source"

type SourceMapping struct {
	V      int    `json:"v"`
	Remote string `json:"remote"`
	Path   string `json:"path"`
}

func parseSourceMapping(data []byte) (SourceMapping, error) {
	var mapping SourceMapping
	decoder := json.NewDecoder(bytes.NewReader(data))
	decoder.DisallowUnknownFields()
	if err := decoder.Decode(&mapping); err != nil {
		return SourceMapping{}, err
	}
	var trailing any
	if err := decoder.Decode(&trailing); err != io.EOF {
		return SourceMapping{}, errors.New("source mapping has trailing content")
	}
	if mapping.V != 1 || !filepath.IsAbs(mapping.Path) || strings.ContainsRune(mapping.Path, 0) || mapping.Remote == "" {
		return SourceMapping{}, errors.New("invalid source mapping")
	}
	config, err := json.Marshal(Config{V: 2, Sources: []Source{{Remote: mapping.Remote}}})
	if err != nil {
		return SourceMapping{}, err
	}
	if _, code := ParseConfig(config); code != "" {
		return SourceMapping{}, errors.New("invalid source remote")
	}
	return mapping, nil
}

func formatSourceMapping(mapping SourceMapping) ([]byte, error) {
	data, err := json.MarshalIndent(mapping, "", "  ")
	if err != nil {
		return nil, err
	}
	if _, err := parseSourceMapping(data); err != nil {
		return nil, err
	}
	return append(data, '\n'), nil
}

// Paths in these facts have already been canonicalized by the filesystem reader.
type SourceFolderFacts struct {
	Exists, GitTop bool
	Uncertain      bool
	Remotes        []string
	UserData       string
}

func sourceState(config Config, mapping *SourceMapping, facts SourceFolderFacts) string {
	if len(config.Sources) == 0 || mapping == nil || mapping.Remote != config.Sources[0].Remote {
		return "not_mapped"
	}
	if !facts.Exists {
		return "missing"
	}
	if facts.Uncertain && !slices.Contains(facts.Remotes, mapping.Remote) {
		return "not_mapped"
	}
	if !facts.GitTop || !slices.Contains(facts.Remotes, mapping.Remote) {
		return "mismatch"
	}
	return "mapped"
}

func pathContains(root, path string) bool {
	rel, err := filepath.Rel(root, path)
	return err == nil && !outside(rel)
}

func sourceFolderRefusal(doanRoot, folder string, facts SourceFolderFacts) string {
	if !facts.Exists {
		return "missing"
	}
	if !facts.GitTop {
		return "not_repository"
	}
	if pathContains(doanRoot, folder) || pathContains(folder, doanRoot) {
		return "overlap"
	}
	if facts.UserData != "" && pathContains(facts.UserData, folder) {
		return "protected"
	}
	return ""
}

// IsSourcePath recognizes virtual names before any parent segment can erase their prefix.
func IsSourcePath(p string) bool {
	prefix, _, _ := strings.Cut(filepath.ToSlash(p)+"/", "/../")
	clean := filepath.ToSlash(filepath.Clean(prefix))
	return clean == strings.TrimSuffix(SourcePrefix, "/") || strings.HasPrefix(clean, SourcePrefix) || strings.HasPrefix(filepath.ToSlash(filepath.Clean(p)), SourcePrefix)
}

func (r *Resolver) resolveSourcePath(p string) (State, string, error) {
	rel := strings.TrimPrefix(filepath.ToSlash(filepath.Clean(p)), SourcePrefix)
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
	return Inside, SourcePrefix + real, nil
}

func (resolver *Resolver) sourceScope(config Config) ([]string, error) {
	scope := []string{}
	seen := map[string]bool{}
	for index, p := range append(append([]string{}, config.Serve...), config.TokenCSS) {
		if !IsSourcePath(p) {
			continue
		}
		state, real, err := resolver.resolveSourcePath(p)
		if err != nil {
			return nil, err
		}
		if state != Inside {
			continue
		}
		rel := strings.TrimPrefix(real, SourcePrefix)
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
