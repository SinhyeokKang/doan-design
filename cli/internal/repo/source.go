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

func resolveSourcePath(doanRoot, sourceRoot, p string) (State, string, error) {
	if !strings.HasPrefix(p, SourcePrefix) {
		return Resolve(doanRoot, doanRoot, p)
	}
	rel := strings.TrimPrefix(p, SourcePrefix)
	if sourceRoot == "" {
		return Missing, "", nil
	}
	for _, part := range strings.Split(filepath.ToSlash(rel), "/") {
		if part == ".." {
			return Outside, "", nil
		}
	}
	if Withheld(rel) {
		return Outside, "", nil
	}
	state, real, err := Resolve(sourceRoot, sourceRoot, rel)
	if err != nil || state != Inside {
		return state, "", err
	}
	if real == "." || Withheld(real) {
		return Outside, "", nil
	}
	return Inside, SourcePrefix + real, nil
}

func sourceScope(config Config, sourceRoot string) ([]string, error) {
	scope := []string{}
	seen := map[string]bool{}
	for _, p := range append(append([]string{}, config.Serve...), config.TokenCSS) {
		if !strings.HasPrefix(p, SourcePrefix) {
			continue
		}
		state, real, err := resolveSourcePath("", sourceRoot, p)
		if err != nil {
			return nil, err
		}
		if state != Inside {
			continue
		}
		rel := strings.TrimPrefix(real, SourcePrefix)
		if p == config.TokenCSS {
			info, err := os.Stat(filepath.Join(sourceRoot, rel))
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
