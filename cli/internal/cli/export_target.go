package cli

import (
	"os"
	"path/filepath"

	"github.com/SinhyeokKang/doan-design/cli/internal/canvas"
	"github.com/SinhyeokKang/doan-design/cli/internal/export"
	"github.com/SinhyeokKang/doan-design/cli/internal/repo"
)

type checkedCanvas struct {
	repo   repo.Repository
	path   string
	source []byte
	model  canvas.Canvas
}

func renderTargetCheck(ctx Context, f Flags, arg string, requireWidth, exporting bool) (checkedCanvas, *Error) {
	unreadable := func(message string) *Error {
		if exporting {
			return unreadableCanvas(message)
		}
		return &Error{Code: "render_refused", Message: "Doan can't read this canvas. " + message, NextSteps: []string{"Run `doan check --json`, fix the canvas, then try again"}}
	}
	readFailure := func(err error) *Error {
		if exporting || os.IsNotExist(err) {
			return exportReadFailure(err)
		}
		return unreadable("Check that the canvas file is readable.")
	}
	r, failure := repository(ctx, f)
	if failure != nil {
		return checkedCanvas{}, failure
	}
	r, failure = attachSource(ctx, r)
	if failure != nil {
		return checkedCanvas{}, failure
	}
	listed, err := repo.Canvases(r.Root)
	if err != nil {
		if exporting {
			return checkedCanvas{}, exportInternal(err)
		}
		return checkedCanvas{}, unreadable("Doan could not list the canvases in this project.")
	}
	canvasPath, ok := export.MatchListed(r.Root, listed, arg)
	if !ok {
		return checkedCanvas{}, &Error{Code: "canvas_not_found", Message: "Canvas not found: " + canvasArgLabel(r.Root, arg), NextSteps: []string{"Run `doan ls --json` and pass a path it lists"}}
	}
	stored, err := os.Stat(filepath.Join(r.Root, filepath.FromSlash(canvasPath)))
	if err != nil {
		return checkedCanvas{}, readFailure(err)
	}
	if stored.Size() > export.MaxBytes {
		if !exporting {
			return checkedCanvas{}, &Error{Code: "render_too_large", Message: "The canvas exceeds 50 MiB", NextSteps: []string{"Reduce the canvas file to 50 MiB or less before rendering"}}
		}
		return checkedCanvas{}, tooLarge([]export.Asset{{Path: canvasPath, Size: stored.Size()}})
	}
	src, err := export.ReadFile(r.Root, canvasPath)
	if err != nil {
		return checkedCanvas{}, readFailure(err)
	}
	model, err := canvas.Parse(canvasPath, src)
	if err != nil {
		return checkedCanvas{}, unreadable("Doan could not parse this canvas.")
	}
	if requireWidth && (!model.HasWidth || model.WidthDup || model.Width < 1) {
		return checkedCanvas{}, unreadable("The canvas needs exactly one `doan:width` meta in its head with a positive whole number.")
	}
	return checkedCanvas{r, canvasPath, src, model}, nil
}
