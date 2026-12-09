package repo

import (
	"bytes"
	"encoding/json"
	"errors"
	"io"
	"math"
	"path"
	"slices"
	"strings"

	"github.com/SinhyeokKang/doan-design/cli/internal/formats"
)

type Config struct {
	V        int      `json:"v"`
	TokenCSS string   `json:"tokenCss,omitempty"`
	Serve    []string `json:"serve,omitempty"`
	Sources  []Source `json:"sources,omitempty"`
}

// Source names only a v3 entry; a v2 source has none and keeps the .doan/source/ prefix.
type Source struct {
	Name   string `json:"name,omitempty"`
	Remote string `json:"remote"`
}

func ParseConfig(data []byte) (Config, string) {
	decoder := json.NewDecoder(bytes.NewReader(data))
	decoder.UseNumber()
	var value any
	if err := decoder.Decode(&value); err != nil {
		return Config{}, "invalid_config"
	}
	var extra any
	if err := decoder.Decode(&extra); err != io.EOF {
		return Config{}, "invalid_config"
	}
	obj, ok := value.(map[string]any)
	if !ok {
		return Config{}, "invalid_config"
	}
	if n, ok := obj["v"].(json.Number); ok {
		// Only a whole v above the known versions can come from a newer Doan; 0, negatives and fractions are broken.
		v, err := n.Float64()
		if v < 1 || (err == nil && v != math.Trunc(v)) {
			return Config{}, "invalid_config"
		}
		if err != nil || v > 3 {
			return Config{}, "unsupported_version"
		}
		obj["v"] = v
	}
	if err := formats.ValidateConfig(value); err != nil {
		return Config{}, "invalid_config"
	}
	config := Config{V: int(obj["v"].(float64)), Serve: []string{}}
	if s, ok := obj["tokenCss"].(string); ok {
		config.TokenCSS = s
	}
	if paths, ok := obj["serve"].([]any); ok {
		for _, p := range paths {
			config.Serve = append(config.Serve, p.(string))
		}
	}
	if sources, ok := obj["sources"].([]any); ok {
		names, remotes := map[string]bool{}, map[string]bool{}
		for _, item := range sources {
			fields := item.(map[string]any)
			source := Source{Remote: fields["remote"].(string)}
			source.Name, _ = fields["name"].(string)
			// The schema cannot refuse a repeated name or remote within the array.
			if (source.Name != "" && names[source.Name]) || remotes[source.Remote] {
				return Config{}, "invalid_config"
			}
			names[source.Name], remotes[source.Remote] = true, true
			config.Sources = append(config.Sources, source)
		}
	}
	return config, ""
}

// MaxSources is config.v3's limit on sources.
const MaxSources = 32

var (
	ErrSourceLinked    = errors.New("Source repository is already linked")
	ErrSourceNameTaken = errors.New("Source name is already used")
	ErrSourceName      = errors.New("Source names use lower-case letters, digits, '.', '_' and '-', start with a letter or digit, and have at most 64 characters")
	ErrTooManySources  = errors.New("A project can link at most 32 source repositories")
	ErrSourceNotFound  = errors.New("No configured source has that name or repository")
	ErrSourceAmbiguous = errors.New("Choose the source with --source-name <name> or --source-remote <owner/repo>")
)

// AddSource returns c with remote added. A first source without a name keeps v2. A second source makes a v2 config v3:
// the first source takes its default name, its .doan/source/ paths move to .doan/sources/<name>/, and promoted is that
// name.
func AddSource(c Config, remote, name string) (next Config, promoted string, err error) {
	if name != "" && !ValidateSourceName(name) {
		return c, "", ErrSourceName
	}
	names := []string{}
	for _, source := range c.Sources {
		if source.Remote == remote {
			return c, "", ErrSourceLinked
		}
		if source.Name == name && name != "" {
			return c, "", ErrSourceNameTaken
		}
		names = append(names, source.Name)
	}
	if len(c.Sources) >= MaxSources {
		return c, "", ErrTooManySources
	}
	next = c
	next.Serve = slices.Clone(c.Serve)
	next.Sources = slices.Clone(c.Sources)
	if len(c.Sources) == 0 {
		next.V = 2
		if name != "" {
			next.V = 3
		}
		next.Sources = []Source{{Name: name, Remote: remote}}
		return next, "", nil
	}
	if c.V == 2 {
		promoted = DefaultSourceName(c.Sources[0].Remote, nil)
		if name == promoted {
			return c, "", ErrSourceNameTaken
		}
		next.Sources[0].Name = promoted
		names = []string{promoted}
		next.TokenCSS = renameSourcePath(c.TokenCSS, promoted)
		for i, p := range next.Serve {
			next.Serve[i] = renameSourcePath(p, promoted)
		}
	}
	if name == "" {
		name = DefaultSourceName(remote, names)
	}
	next.V = 3
	next.Sources = append(next.Sources, Source{Name: name, Remote: remote})
	return next, promoted, nil
}

func renameSourcePath(p, name string) string {
	kind, _, rel, ok := ParseVirtualSourcePath(p)
	if kind != VirtualSingle || !ok {
		return p
	}
	return path.Join(SourcesPrefix+name, rel)
}

// FindSource returns the index of the source target names: its name, owner/repo or github.com/owner/repo.
func FindSource(c Config, target string) (int, bool) {
	remote := target
	if identity := GitHubIdentity(strings.TrimPrefix(target, "github.com/")); identity != "" {
		remote = identity
	}
	i := slices.IndexFunc(c.Sources, func(s Source) bool { return (s.Name != "" && s.Name == target) || s.Remote == remote })
	return i, i >= 0
}

// RemoveSource returns c without the source target names. The last source's removal returns v1; a v3 config with
// sources left stays v3, so canvases keep their .doan/sources/<name>/ links. Paths stay configured.
func RemoveSource(c Config, target string) (Config, error) {
	i, ok := FindSource(c, target)
	if !ok {
		return c, ErrSourceNotFound
	}
	next := c
	next.Sources = slices.Delete(slices.Clone(c.Sources), i, i+1)
	if len(next.Sources) == 0 {
		next.V, next.Sources = 1, nil
	}
	return next, nil
}
