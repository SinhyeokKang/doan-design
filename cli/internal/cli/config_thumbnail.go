package cli

import (
	"errors"
	"io"
	"io/fs"
	"os"
	"path/filepath"

	"github.com/SinhyeokKang/doan-design/cli/internal/repo"
	"github.com/SinhyeokKang/doan-design/cli/internal/thumbnail"
)

func thumbnailRequested(f Flags) bool { return f.Given["thumbnail"] || f.Given["thumbnail-clear"] }

// configThumbnail writes or clears the project image in the main checkout's Doan root, which every worktree shares.
func configThumbnail(ctx Context, f Flags, args []string) (Outcome, *Error) {
	if f.Given["thumbnail"] && f.ThumbnailClear {
		return Outcome{}, usageError("--thumbnail and --thumbnail-clear cannot be combined")
	}
	for name := range f.Given {
		if name != "thumbnail" && name != "thumbnail-clear" && name != "json" && name != "repo" {
			return Outcome{}, usageError("Project image changes must be made separately from other config writes")
		}
	}
	if len(args) != 0 {
		return Outcome{}, usageError("config takes no positional arguments")
	}
	if !f.Given["thumbnail"] && !f.ThumbnailClear {
		return Outcome{}, usageError("--thumbnail-clear takes no value")
	}
	if f.Given["thumbnail"] && f.Thumbnail == "" {
		return Outcome{}, usageError("--thumbnail needs an image path")
	}
	r, failure := repository(ctx, f)
	if failure != nil {
		return Outcome{}, failure
	}
	shared, reason, _ := thumbnail.FindRoot(r.Root, ctx.Home)
	if reason != "" {
		return Outcome{}, thumbnailUnavailable(reason)
	}
	var data []byte
	if !f.ThumbnailClear {
		source := f.Thumbnail
		if !filepath.IsAbs(source) {
			source = filepath.Join(ctx.Start, source)
		}
		if data, failure = readThumbnailSource(source); failure != nil {
			return Outcome{}, failure
		}
	}
	result := map[string]any{"repo": r.Root}
	if f.ThumbnailClear {
		path, removed, err := thumbnail.Clear(shared)
		if err != nil {
			return Outcome{}, thumbnailWriteFailed("remove", err)
		}
		result["thumbnail"], result["cleared"], result["changed"] = path, true, removed
	} else {
		path, err := thumbnail.Write(shared, data)
		if err != nil {
			return Outcome{}, thumbnailWriteFailed("save", err)
		}
		result["thumbnail"], result["cleared"], result["changed"] = path, false, true
	}
	addStorageResult(result, repo.ReadStorage(shared, ctx.Home))
	return Outcome{Result: result}, nil
}

func readThumbnailSource(path string) ([]byte, *Error) {
	// Judge before opening: opening a FIFO waits for a writer.
	if info, err := os.Stat(path); err != nil || !info.Mode().IsRegular() {
		return nil, imageRefused(thumbnail.Unreadable)
	}
	file, err := os.Open(path)
	if err != nil {
		return nil, imageRefused(thumbnail.Unreadable)
	}
	defer file.Close()
	info, err := file.Stat()
	if err != nil || !info.Mode().IsRegular() {
		return nil, imageRefused(thumbnail.Unreadable)
	}
	if info.Size() > thumbnail.MaxBytes {
		return nil, imageRefused(thumbnail.TooLarge)
	}
	data, err := io.ReadAll(io.LimitReader(file, thumbnail.MaxBytes+1))
	if err != nil {
		return nil, imageRefused(thumbnail.Unreadable)
	}
	made, err := thumbnail.Make(data)
	var rejected *thumbnail.Rejected
	if errors.As(err, &rejected) {
		return nil, imageRefused(rejected.Reason)
	}
	if err != nil {
		return nil, internal(err)
	}
	return made, nil
}

func imageRefused(reason string) *Error {
	steps := []string{"Choose a still PNG, JPEG, WebP or GIF image within 20 MB and 8192 × 8192 pixels"}
	switch reason {
	case thumbnail.TooLarge:
		return &Error{Code: "image_too_large", Message: "The image is larger than 20 MB", NextSteps: steps}
	case thumbnail.TooManyPixels:
		return &Error{Code: "image_too_many_pixels", Message: "The image is larger than 8192 × 8192 pixels", NextSteps: steps}
	case thumbnail.Animated:
		return &Error{Code: "image_animated", Message: "The image is animated", NextSteps: steps}
	case thumbnail.Unsupported:
		return &Error{Code: "image_unsupported", Message: "The file is not a PNG, JPEG, WebP or GIF image", NextSteps: steps}
	}
	return &Error{Code: "image_unreadable", Message: "Cannot read the image", NextSteps: steps}
}

func thumbnailUnavailable(reason string) *Error {
	message, step := "Doan can't find this repository's main checkout, so the project image can't be saved", "Run this in a repository whose main checkout is set up for Doan"
	switch reason {
	case thumbnail.MainMissing:
		message, step = "The main checkout no longer exists, so the project image can't be saved", "Restore the main checkout, then retry"
	case thumbnail.MainNotSetUp:
		message, step = "The main checkout is not set up for Doan, so the project image can't be saved", "Set up Doan in the main checkout at the same folder (`doan init`), then retry"
	}
	return &Error{Code: "thumbnail_unavailable", Message: message, NextSteps: []string{step}}
}

func thumbnailWriteFailed(action string, err error) *Error {
	// The underlying reason only: CLI messages carry no absolute path.
	var pe *fs.PathError
	var le *os.LinkError
	if errors.As(err, &pe) {
		err = pe.Err
	} else if errors.As(err, &le) {
		err = le.Err
	}
	return &Error{Code: "thumbnail_write_failed", Message: "Cannot " + action + " the project image: " + err.Error(), NextSteps: []string{"Check that the main checkout's .doan folder is writable, then retry"}}
}
