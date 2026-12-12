package cli

import (
	"os"
	"path"
	"path/filepath"
	"strings"

	"github.com/SinhyeokKang/doan-design/cli/internal/canvas"
	"github.com/SinhyeokKang/doan-design/cli/internal/check"
	"github.com/SinhyeokKang/doan-design/cli/internal/export"
	"github.com/SinhyeokKang/doan-design/cli/internal/repo"
)

func checkState(s repo.State) check.State {
	switch s {
	case repo.Inside:
		return check.In
	case repo.Outside:
		return check.Outside
	case repo.Unmapped:
		return check.Unmapped
	default:
		return check.Missing
	}
}
func CheckInput(r repo.Repository) (check.Input, error) {
	return checkInput(r, repo.NewSourceResolver(r.Root, r.Sources))
}

// resolver is shared by every canvas, stylesheet and implements path of one check.
func checkInput(r repo.Repository, resolver *repo.Resolver) (check.Input, error) {
	in := check.Input{Canvases: []canvas.Canvas{}, Unparsable: map[string]string{}, Reach: map[string][]check.CSSRef{}, CSS: map[string]canvas.Scan{}, CustomCSS: map[string]canvas.CustomText{}, Implements: map[string]check.State{}, ComponentTargets: map[string]bool{}}
	in.UnmappedSources = map[string]bool{}
	for _, source := range r.Sources {
		if source.State != "mapped" {
			in.UnavailableSources = append(in.UnavailableSources, source.Prefix())
		}
	}
	files, e := scanCanvases(r.Root)
	if e != nil {
		return in, e
	}
	if in.MiscasedCanvases, e = repo.MiscasedCanvases(r.Root); e != nil {
		return in, e
	}
	for _, file := range files {
		if file.ReadError != nil {
			return in, file.ReadError
		}
	}
	if r.Config.TokenCSS != "" {
		state, p, e := resolver.Resolve(r.Root, r.Config.TokenCSS)
		if e != nil {
			return in, e
		}
		if state == repo.Inside {
			st, e := os.Stat(resolver.FilePath(p))
			if e != nil {
				return in, e
			}
			if !st.Mode().IsRegular() {
				state = repo.Missing
			}
		}
		in.TokenCSS = check.TokenCSS{Configured: true, Path: r.Config.TokenCSS, RealPath: p, State: checkState(state)}
	}
	for _, entry := range r.Config.Serve {
		state, real, e := resolver.Resolve(r.Root, entry)
		if e != nil {
			return in, e
		}
		clean := filepath.ToSlash(filepath.Clean(entry))
		withheld := repo.Withheld(clean) || (state == repo.Inside && repo.Withheld(real))
		if sourceRoot, rel := resolver.FileLocation(clean); !withheld && state == repo.Outside && sourceRoot != r.Root && !strings.Contains("/"+filepath.ToSlash(entry)+"/", "/../") {
			srcState, srcReal, e := repo.Resolve(sourceRoot, sourceRoot, rel)
			if e != nil {
				return in, e
			}
			withheld = srcState == repo.Inside && repo.Withheld(srcReal)
		}
		if withheld {
			in.WithheldServe = append(in.WithheldServe, entry)
		}
	}
	served, e := repo.Scope(r.Root, r.Config)
	if e != nil {
		return in, e
	}
	served = append(served, resolver.SourceScope()...)
	in.Served = func(p string) bool { return repo.Served(p, served) }
	docs := newDocReader(r.Root, resolver, in.Served)
	in.Docs = map[string][]check.Doc{}
	for _, file := range files {
		c := file.Model
		if file.ParseError != nil {
			in.Unparsable[c.Path] = file.ParseError.Error()
			continue
		}
		in.Canvases = append(in.Canvases, c)
		if in.Docs[c.Path], e = docs.canvasDocs(c); e != nil {
			return in, e
		}
		for _, frame := range c.Frames {
			if frame.Implements == nil {
				continue
			}
			p := *frame.Implements
			if p == "" {
				in.Implements[p] = check.Missing
				continue
			}
			s, _, e := resolver.Resolve(r.Root, p)
			if e != nil {
				return in, e
			}
			in.Implements[p] = checkState(s)
		}
		visited := map[string]bool{}
		var visit func(string, string, bool) error
		visit = func(from, href string, direct bool) error {
			p, ok := canvas.LocalPath(href)
			if !ok {
				return nil
			}
			state, real, e := resolver.ResolveURL(filepath.Join(r.Root, filepath.Dir(from)), p)
			if e != nil {
				return e
			}
			if state == repo.Unmapped {
				in.UnmappedSources[c.Path] = true
			}
			if state == repo.Inside {
				st, e := os.Stat(resolver.FilePath(real))
				if e != nil {
					return e
				}
				if !st.Mode().IsRegular() {
					state = repo.Missing
				}
			}
			if !direct && state == repo.Missing {
				return nil
			}
			in.Reach[c.Path] = append(in.Reach[c.Path], check.CSSRef{From: from, Href: href, RealPath: real, State: checkState(state), Direct: direct})
			if state != repo.Inside || visited[real] {
				return nil
			}
			visited[real] = true
			scan, ok := in.CSS[real]
			if !ok {
				b, e := os.ReadFile(resolver.FilePath(real))
				if e != nil {
					return e
				}
				text := string(b)
				scan = canvas.ScanCSS(text, canvas.Stylesheet)
				in.CSS[real] = scan
				in.CustomCSS[real] = canvas.ScanCustom(text, canvas.Stylesheet)
			}
			for _, href := range scan.Imports {
				if e := visit(real, href, false); e != nil {
					return e
				}
			}
			return nil
		}
		for _, href := range append(append([]string{}, c.Links...), c.Styles.Imports...) {
			if e := visit(c.Path, href, true); e != nil {
				return in, e
			}
		}
		if e := readScripts(r.Root, resolver, &in, c); e != nil {
			return in, e
		}
	}
	return in, nil
}

// readScripts reads the served local scripts of a canvas with no playable frame. A script that is missing or
// not served never runs, so it is skipped without a finding.
func readScripts(root string, resolver *repo.Resolver, in *check.Input, c canvas.Canvas) error {
	for _, f := range c.Frames {
		if canvas.Playable(c, f.ID) {
			return nil
		}
	}
	read := map[string]bool{}
	for _, src := range c.ScriptSrcs {
		p, ok := canvas.LocalPath(src)
		if !ok {
			continue
		}
		state, real, e := resolver.Resolve(filepath.Join(root, filepath.Dir(c.Path)), p)
		if e != nil {
			return e
		}
		if state != repo.Inside || read[real] || !in.Served(real) {
			continue
		}
		file := resolver.FilePath(real)
		if st, e := os.Stat(file); e != nil || !st.Mode().IsRegular() {
			continue
		}
		b, e := os.ReadFile(file)
		if e != nil {
			continue
		}
		read[real] = true
		if in.Scripts == nil {
			in.Scripts = map[string][]check.Script{}
		}
		in.Scripts[c.Path] = append(in.Scripts[c.Path], check.Script{Path: real, Text: string(b)})
	}
	return nil
}
func Check(ctx Context, f Flags, args []string) (Outcome, *Error) {
	r, failure := repository(ctx, f)
	if failure != nil {
		return Outcome{}, failure
	}
	r, failure = attachSource(ctx, r)
	if failure != nil {
		return Outcome{}, failure
	}
	for _, arg := range args {
		if _, failure := checkPathKind(arg); failure != nil {
			return Outcome{}, failure
		}
	}
	resolver := repo.NewSourceResolver(r.Root, r.Sources)
	in, e := checkInput(r, resolver)
	if e != nil {
		return Outcome{}, internal(e)
	}
	checked := len(in.Canvases) + len(in.Unparsable)
	inScope := checked
	if len(args) > 0 {
		listed := make([]string, 0, checked)
		for _, c := range in.Canvases {
			listed = append(listed, c.Path)
		}
		for p := range in.Unparsable {
			listed = append(listed, p)
		}
		if in.Scope, failure = checkScope(r.Root, resolver, in, listed, args); failure != nil {
			return Outcome{}, failure
		}
	}
	findings := check.Run(in)
	if in.Scope != nil {
		inScope = scopeSize(in.Scope, findings)
	}
	summary := check.Summarize(findings, inScope)
	exit := 0
	if summary.Errors > 0 {
		exit = 4
	}
	o := Outcome{Result: map[string]any{"findings": findings, "summary": summary}, Exit: exit}
	if len(args) > 0 {
		o.Checked = &checked
	}
	return o, nil
}

// scopeSize counts the canvases in scope and those outside it that a marker finding brings into the report.
func scopeSize(scope map[string]bool, findings []check.Finding) int {
	outside := map[string]bool{}
	for _, f := range findings {
		if (f.Code == check.ComponentNotFound || f.Code == check.ComponentShared) && !scope[f.Path] {
			outside[f.Path] = true
		}
	}
	return len(scope) + len(outside)
}

type checkKind int

const (
	checkCanvas checkKind = iota
	checkCSS
	checkConfig
	checkDoc
)

// checkPathKind reads only the path string, so a path of no accepted kind fails before any canvas is read.
func checkPathKind(arg string) (checkKind, *Error) {
	clean := filepath.Clean(arg)
	escapes := !filepath.IsAbs(arg) && (clean == ".." || strings.HasPrefix(clean, ".."+string(filepath.Separator)))
	switch {
	case arg == "" || strings.HasSuffix(arg, "/") || escapes:
	case strings.EqualFold(filepath.Ext(arg), ".html"):
		return checkCanvas, nil
	case filepath.Ext(arg) == ".css":
		return checkCSS, nil
	case filepath.Ext(arg) == ".md":
		return checkDoc, nil
	case filepath.Base(arg) == "config.json":
		return checkConfig, nil
	}
	return 0, pathKindError(arg)
}

func pathKindError(arg string) *Error {
	return usageError("check takes paths inside the repo to canvases (.html), stylesheets (.css), documents (.md) or .doan/config.json: " + arg)
}

// checkScope turns check's paths into the canvases to report (nil, for the config, means all) and adds named canvas
// ids to in.ComponentTargets. root is the repository's canonical root; listed holds every canvas check read.
func checkScope(root string, resolver *repo.Resolver, in check.Input, listed, args []string) (map[string]bool, *Error) {
	scope := map[string]bool{}
	whole := false
	for _, arg := range args {
		kind, failure := checkPathKind(arg)
		if failure != nil {
			return nil, failure
		}
		abs := arg
		if !filepath.IsAbs(abs) {
			abs = filepath.Join(root, abs)
		}
		switch kind {
		case checkCanvas:
			// Only the folder is resolved: a canvas link is not listed, so it must not resolve to its target.
			if _, inside, e := realInRepo(root, filepath.Dir(abs)); e != nil {
				return nil, internal(e)
			} else if !inside {
				return nil, pathKindError(arg)
			}
			p, ok := export.MatchListed(root, listed, arg)
			if !ok {
				return nil, &Error{Code: "canvas_not_found", Message: "Canvas not found: " + canvasArgLabel(root, arg), NextSteps: []string{"Run `doan ls --json` and pass a path it lists"}}
			}
			scope[p] = true
			for _, c := range in.Canvases {
				if c.Path == p && c.ValidID() {
					in.ComponentTargets[c.ID] = true
				}
			}
		case checkConfig:
			p, inside, e := realInRepo(root, abs)
			if e != nil {
				return nil, internal(e)
			}
			if !inside || p != ".doan/config.json" {
				return nil, pathKindError(arg)
			}
			whole = true
		case checkCSS:
			p, inside, e := checkCSSPath(root, resolver, arg)
			if e != nil {
				return nil, internal(e)
			}
			if !inside {
				return nil, pathKindError(arg)
			}
			found := false
			for c, refs := range in.Reach {
				for _, ref := range refs {
					reached := (ref.State == check.In || ref.State == check.Unmapped) && ref.RealPath == p
					if ref.State == check.Missing && ref.Direct {
						// A deleted stylesheet has no real path; compare where the canvas's href would have put it.
						href, _ := canvas.LocalPath(ref.Href)
						q, inside, e := checkCSSPath(root, resolver, filepath.Join(filepath.Dir(ref.From), href))
						if e != nil {
							return nil, internal(e)
						}
						reached = inside && q == p
					}
					if reached {
						scope[c] = true
						found = true
					}
				}
			}
			if !found {
				return nil, usageError("No canvas links or imports " + p)
			}
		case checkDoc:
			// A document no canvas attaches has nothing to check, so it adds no canvas and no finding.
			p, inside, e := checkCSSPath(root, resolver, arg)
			if e != nil {
				return nil, internal(e)
			}
			if !inside {
				return nil, pathKindError(arg)
			}
			for c, docs := range in.Docs {
				for _, d := range docs {
					if d.Path == p {
						scope[c] = true
					}
				}
			}
		}
	}
	if whole {
		return nil, nil
	}
	return scope, nil
}

// Source CSS lives in a virtual directory; local paths retain realInRepo's missing-tail and root-alias handling.
func checkCSSPath(root string, resolver *repo.Resolver, arg string) (string, bool, error) {
	p := arg
	if filepath.IsAbs(arg) {
		var err error
		p, err = filepath.Rel(root, arg)
		if err != nil {
			return "", false, err
		}
		if p == ".." || strings.HasPrefix(p, ".."+string(filepath.Separator)) {
			var inside bool
			p, inside, err = realInRepo(root, arg)
			if err != nil || !inside {
				return "", false, err
			}
		} else {
			p = filepath.ToSlash(p)
		}
	}
	if resolver.IsSourcePath(p) {
		// Keep the missing suffix while resolving each surviving source parent
		// under the same boundaries as the original stylesheet reference.
		existing, tail := p, ""
		for {
			state, real, err := resolver.Resolve(root, existing)
			if err != nil || state == repo.Outside {
				return "", false, err
			}
			if state == repo.Inside || state == repo.Unmapped {
				return path.Join(real, tail), true, nil
			}
			parent := filepath.Dir(existing)
			if _, _, rel, ok := repo.ParseVirtualSourcePath(parent); !resolver.IsSourcePath(parent) || !ok || rel == "" {
				// A mapped source has no physical mount in the Doan tree.
				written := filepath.ToSlash(filepath.Clean(p))
				if physical, _ := resolver.FileLocation(written); physical != root {
					return written, true, nil
				}
				break
			}
			tail = filepath.Join(filepath.Base(existing), tail)
			existing = parent
		}
	}
	if !filepath.IsAbs(arg) {
		arg = filepath.Join(root, arg)
	}
	return realInRepo(root, arg)
}

// realInRepo returns abs relative to the repository with links and the root's other spellings resolved; a missing
// tail is kept as written after its nearest existing folder.
func realInRepo(root, abs string) (string, bool, error) {
	existing, rest := filepath.Clean(abs), ""
	for {
		state, rel, e := repo.InsideRelative(root, existing)
		if e != nil {
			return "", false, e
		}
		switch state {
		case repo.Inside:
			return path.Join(rel, filepath.ToSlash(rest)), true, nil
		case repo.Outside:
			return "", false, nil
		}
		parent := filepath.Dir(existing)
		if parent == existing {
			return "", false, nil
		}
		rest = filepath.Join(filepath.Base(existing), rest)
		existing = parent
	}
}
