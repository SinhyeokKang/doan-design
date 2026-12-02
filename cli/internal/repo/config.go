package repo

import (
	"bytes"
	"encoding/json"
	"github.com/SinhyeokKang/doan-design/cli/internal/formats"
	"io"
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
		v, err := n.Float64()
		if err != nil || (v != 1 && v != 2 && v != 3) {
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
