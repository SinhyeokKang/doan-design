package cli

import (
	"errors"
	"github.com/SinhyeokKang/doan-design/cli/internal/canvas"
	"github.com/SinhyeokKang/doan-design/cli/internal/repo"
	"io/fs"
	"os"
	"path/filepath"
	"sort"
)

type canvasFile struct {
	Model      canvas.Canvas
	ParseError error
	ReadError  error
}

// scanCanvases keeps a file that cannot be read as a ReadError entry with only its path.
// Only an enumeration failure fails the scan, because then the set of files is unknown.
func scanCanvases(root string) ([]canvasFile, error) {
	files, folders, e := scanFiles(root, canvas.Parse)
	if e != nil {
		return nil, e
	}
	if len(folders) > 0 {
		return nil, folders[0].Err
	}
	return files, nil
}

// scanListing is scanCanvases for ls, which also lists what it can around a folder it could not read and reads
// only what it lists.
func scanListing(root string) ([]canvasFile, []repo.UnreadableFolder, error) {
	return scanFiles(root, canvas.ParseListing)
}

func scanFiles(root string, parse func(string, []byte) (canvas.Canvas, error)) ([]canvasFile, []repo.UnreadableFolder, error) {
	paths, folders, e := repo.CanvasListing(root)
	if e != nil {
		return nil, nil, e
	}
	files := []canvasFile{}
	for _, p := range paths {
		b, e := os.ReadFile(filepath.Join(root, p))
		if e != nil {
			files = append(files, canvasFile{Model: canvas.Canvas{Path: p}, ReadError: e})
			continue
		}
		c, e := parse(p, b)
		files = append(files, canvasFile{Model: c, ParseError: e})
	}
	return files, folders, nil
}

// readFailure names the repo-relative path and the cause; the OS error itself carries the absolute path.
func readFailure(code, path string, e error) map[string]string {
	cause := "read failed"
	var pathError *fs.PathError
	if errors.As(e, &pathError) {
		cause = pathError.Err.Error()
	}
	return map[string]string{"code": code, "message": "Cannot read " + path + ": " + cause}
}
func List(ctx Context, f Flags, args []string) (Outcome, *Error) {
	if len(args) != 0 {
		return Outcome{}, usageError("ls takes no positional arguments")
	}
	if f.Given["below"] && !f.JSON {
		return Outcome{}, usageError("--below requires --json")
	}
	r, failure, searched := findRepository(ctx, f)
	if failure != nil {
		if failure.Code == "repo_not_found" && searched != "" {
			storage := repo.ReadStorage(searched, ctx.Home)
			failure.StorageReason = notFoundStorageReason(searched, storage)
			if f.Below {
				failure.Below, failure.BelowTruncated, failure.WorktreeRoot = repo.Below(searched, ctx.Home, storage)
			}
		} else if f.Below && failure.Config != "" && (failure.Code == "invalid_config" || failure.Code == "unsupported_version") {
			root := filepath.Dir(filepath.Dir(failure.Config))
			failure.Below, failure.BelowTruncated, failure.WorktreeRoot = repo.Below(root, ctx.Home, repo.ReadStorage(root, ctx.Home))
		}
		return Outcome{}, failure
	}
	r, failure = attachSource(ctx, r)
	if failure != nil {
		return Outcome{}, failure
	}
	canvases, folders, e := scanListing(r.Root)
	if e != nil {
		return Outcome{}, internal(e)
	}
	scope, e := repo.Scope(r.Root, r.Config)
	if e != nil {
		return Outcome{}, internal(e)
	}
	resolver := repo.NewSourceResolver(r.Root, r.Sources)
	served := append(append([]string{}, scope...), resolver.SourceScope()...)
	docs := newDocReader(r.Root, resolver, func(p string) bool { return repo.Served(p, served) })
	docs.lenient = true
	items := []map[string]any{}
	for _, file := range canvases {
		c := file.Model
		frames := []any{}
		item := map[string]any{"path": c.Path, "frames": frames, "docs": []any{}}
		if file.ReadError != nil {
			item["error"] = readFailure("unreadable_canvas", c.Path, file.ReadError)
		} else if file.ParseError == nil {
			if c.ValidID() {
				item["id"] = c.ID
			}
			if c.HasWidth && !c.WidthDup && c.Width > 0 {
				item["width"] = c.Width
			}
			if c.Title != "" {
				item["title"] = c.Title
			}
			for _, frame := range c.Frames {
				v := map[string]any{"id": frame.ID}
				if frame.Title != nil {
					v["title"] = *frame.Title
				}
				if frame.Implements != nil {
					v["implements"] = *frame.Implements
				}
				if frame.Parent != nil {
					v["parent"] = *frame.Parent
				}
				v["number"] = frame.Number
				frames = append(frames, v)
			}
			item["frames"] = frames
			listed, e := listDocs(docs, c)
			if e != nil {
				return Outcome{}, internal(e)
			}
			item["docs"] = listed
		}
		items = append(items, item)
	}
	// A folder row is not a canvas; its own code lets a reader tell it from an unreadable canvas file.
	for _, folder := range folders {
		items = append(items, map[string]any{"path": folder.Path, "frames": []any{}, "error": readFailure("unreadable_folder", folder.Path, folder.Err)})
	}
	sort.SliceStable(items, func(i, j int) bool {
		return items[i]["path"].(string) < items[j]["path"].(string)
	})
	result := map[string]any{"root": r.Root, "scope": scope, "canvases": items}
	if len(r.Sources) > 0 {
		result["sources"] = r.Sources
	}
	// Readers of the v2 contract read the one source here.
	if r.Config.V == 2 && len(r.Sources) == 1 {
		result["source"] = r.Sources[0]
	}
	storage := repo.ReadStorage(r.Root, ctx.Home)
	addStorageResult(result, storage)
	if f.Below {
		below, cut, worktree := repo.Below(r.Root, ctx.Home, storage)
		if below != nil {
			result["below"] = below
			result["worktreeRoot"] = worktree
		}
		if cut {
			result["belowTruncated"] = true
		}
	}
	if git := repo.ReadGit(r.Root, ctx.Home); git != nil {
		result["git"] = git
	}
	return Outcome{Result: result}, nil
}

// listDocs is a canvas's ls docs: each document once, in meta order, without check's duplicates.
func listDocs(docs *docReader, c canvas.Canvas) ([]any, error) {
	resolved, err := docs.canvasDocs(c)
	if err != nil {
		return nil, err
	}
	listed := []any{}
	for _, d := range resolved {
		if d.Duplicate {
			continue
		}
		v := map[string]any{"path": d.Path, "title": d.Title}
		if d.Problem != "" {
			v["problem"] = d.Problem
		}
		listed = append(listed, v)
	}
	return listed, nil
}
