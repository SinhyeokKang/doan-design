package cli

import (
	"crypto/rand"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"os"
	"os/signal"
	"path"
	"path/filepath"
	"strings"
	"sync"
	"syscall"
	"unicode/utf8"

	"github.com/SinhyeokKang/doan-design/cli/internal/canvas"
	"github.com/SinhyeokKang/doan-design/cli/internal/export"
	"github.com/SinhyeokKang/doan-design/cli/internal/repo"
	"github.com/SinhyeokKang/doan-design/cli/internal/thumbnail"
)

// Export writes one canvas as a single HTML file that opens without Doan, the repository or a network, or with --webp
// one frame or element as the running app renders it. Checks run in the documented error-code order: arguments,
// repository, canvas, frame or element, then references and size, or the app's render; then output.
func Export(ctx Context, f Flags, args []string) (Outcome, *Error) {
	spec, failure := exportArgs(args, f.Output, f.Frames, f.Elements, f.Prototype, f.WebP)
	if failure != nil {
		return Outcome{}, failure
	}
	arg := spec.arg
	var frame *string
	if spec.prototype {
		frame = &spec.id
	}
	output := f.Output
	if !filepath.IsAbs(output) {
		output = filepath.Join(ctx.Start, output)
	}
	output = filepath.Clean(output)
	inside, err := export.UnderDoan(output)
	if err != nil {
		return Outcome{}, exportInternal(err)
	}
	if inside {
		return Outcome{}, usageError("Choose an output outside any .doan directory: a file there is listed as a canvas")
	}
	target, failure := renderTargetCheck(ctx, f, arg, true, true)
	if failure != nil {
		return Outcome{}, failure
	}
	r, canvasPath, src, model := target.repo, target.path, target.source, target.model
	if spec.webp {
		return exportWebP(ctx, f, r.Root, canvasPath, model, spec, output)
	}
	// The frame is judged before Inline so a wrong frame id does not cost a full inline of the canvas.
	var played canvas.PrototypeFrame
	if frame != nil {
		var refusal canvas.PrototypeRefusal
		if played, refusal = canvas.PrototypeTarget(model, *frame); refusal != canvas.PrototypeOK {
			return Outcome{}, prototypeFrameFailure(refusal, *frame, canvasPath)
		}
	}
	inlined, err := export.InlineSource(r.Root, r.Config, r.Sources, canvasPath, src)
	if err != nil {
		return Outcome{}, exportInternal(err)
	}
	// References first, then size, as in the docs. Past the size limit Inline stops early, so the refusals it
	// found are the ones before the stop.
	if len(inlined.Refused) > 0 {
		return Outcome{}, refusedReferences(canvasPath, inlined.Refused)
	}
	self := export.Asset{Path: canvasPath, Size: int64(len(src))}
	if inlined.TooLarge {
		return Outcome{}, tooLarge(append(inlined.Largest, self))
	}
	assets := append(inlined.Assets, self)
	stem := strings.TrimSuffix(path.Base(canvasPath), path.Ext(canvasPath))
	meta := export.Meta{Name: stem, Width: model.Width, External: len(inlined.External)}
	var page []byte
	var proto export.Proto
	// nil for a canvas without documents, whose result keeps its shape.
	var skipped []export.SkippedImage
	if frame != nil {
		proto = export.ProtoGroup(model, played.ID)
		page, err = export.AssemblePrototype(meta, proto, inlined.HTML)
	} else {
		docs, failure := exportDocs(r, model, int64(len(inlined.HTML)))
		if failure != nil {
			return Outcome{}, failure
		}
		if docs.TooLarge {
			return Outcome{}, tooLarge(append(append(assets, docs.Largest...), self))
		}
		assets = append(assets, docs.Assets...)
		if len(model.Docs) > 0 {
			skipped = docs.Skipped
		}
		meta.Project = exportProjectName(r.Root, repo.ReadGit(r.Root, ctx.Home))
		meta.Thumbnail = exportThumbnail(r.Root, ctx.Home)
		page, err = export.AssembleDocs(meta, model, inlined.HTML, docs)
	}
	if err != nil {
		return Outcome{}, exportInternal(err)
	}
	if ok, _ := export.SizeCheck(int64(len(page)), nil); !ok {
		return Outcome{}, tooLarge(assets)
	}
	if failure := writeExport(ctx, output, f.Force, page); failure != nil {
		return Outcome{}, failure
	}
	result := map[string]any{"path": canvasPath, "output": output, "bytes": len(page), "frames": len(model.Frames), "external": inlined.External, "links": inlined.Links}
	var skippedText string
	if skipped != nil {
		list := []map[string]string{}
		lines := []string{}
		for _, img := range skipped {
			list = append(list, map[string]string{"doc": img.Doc, "image": img.Image, "reason": img.Reason})
			lines = append(lines, listLine(img.Image, img.Reason+" (in "+img.Doc+")"))
		}
		result["skippedDocImages"] = list
		if len(lines) == 1 {
			skippedText = "\nLeft out 1 document image, which shows as a broken image:\n" + lines[0]
		} else if len(lines) > 1 {
			skippedText = fmt.Sprintf("\nLeft out %d document images, which show as broken images:\n", len(lines)) + strings.Join(lines, "\n")
		}
	}
	if frame != nil {
		result["prototype"] = true
		result["linkedFrames"] = len(proto.Frames) - 1
		return Outcome{Result: result, Text: fmt.Sprintf("Exported %s frame %s to %s (%d bytes)", canvasPath, *frame, output, len(page))}, nil
	}
	return Outcome{Result: result, Text: fmt.Sprintf("Exported %s to %s (%d bytes)", canvasPath, output, len(page)) + skippedText}, nil
}

// exportDocs reads the canvas's documents as ls lists them, a repeated one once; used is what the canvas already takes
// of the size limit. A document that cannot show still goes in by title and path, and the viewer says why.
func exportDocs(r repo.Repository, model canvas.Canvas, used int64) (export.Docs, *Error) {
	if len(model.Docs) == 0 {
		return export.Docs{}, nil
	}
	scope, err := repo.Scope(r.Root, r.Config)
	if err != nil {
		return export.Docs{}, exportInternal(err)
	}
	resolver := repo.NewSourceResolver(r.Root, r.Sources)
	served := append(append([]string{}, scope...), resolver.SourceScope()...)
	reader := newDocReader(r.Root, resolver, func(p string) bool { return repo.Served(p, served) })
	reader.lenient = true
	attached, err := reader.canvasDocs(model)
	if err != nil {
		return export.Docs{}, exportInternal(err)
	}
	var docs []export.Doc
	for _, d := range attached {
		if !d.Duplicate {
			docs = append(docs, export.Doc{Path: d.Path, Title: d.Title, Problem: d.Problem})
		}
	}
	out, err := export.InlineDocs(r.Root, r.Config, r.Sources, docs, used)
	if err != nil {
		return export.Docs{}, exportInternal(err)
	}
	return out, nil
}

// canvasArgLabel names the canvas argument without an absolute path, which an export message must not hold:
// repo-relative when its directory is in the repository, also through a link, otherwise only the file name.
func canvasArgLabel(root, arg string) string {
	if !filepath.IsAbs(arg) {
		return arg
	}
	if state, rel, err := repo.InsideRelative(root, filepath.Dir(arg)); err == nil && state == repo.Inside {
		return path.Join(rel, filepath.Base(arg))
	}
	return filepath.Base(arg)
}

func exportReadFailure(err error) *Error {
	if os.IsNotExist(err) {
		return &Error{Code: "canvas_not_found", Message: "The canvas is no longer there", NextSteps: []string{"Run `doan ls --json` and pass a path it lists"}}
	}
	return exportInternal(err)
}

// unreadableCanvas has no reference lines: the app tells "can't read this canvas" from "can't include a file"
// by their absence.
func unreadableCanvas(message string) *Error {
	return &Error{Code: "export_refused", Message: "Doan can't read this canvas. " + message, NextSteps: []string{"Run `doan check --json`, fix the canvas, then export again"}}
}

// The app reads the lines that start with "- " from export_refused and export_too_large messages, each cut at
// its last ": ", so an item may hold ": " and a detail may not (app/src/main/canvasExport.ts `listed`).
func listLine(item, detail string) string {
	item = strings.NewReplacer("\r", " ", "\n", " ").Replace(item)
	detail = strings.NewReplacer("\r", " ", "\n", " ", ": ", " ").Replace(detail)
	return "- " + item + ": " + detail
}

func refusedReferences(canvasPath string, refused []export.Refusal) *Error {
	lines := []string{"The canvas uses files Doan can't include:"}
	for _, r := range refused {
		detail := r.Reason
		if r.From != canvasPath {
			detail += " (in " + r.From + ")"
		}
		lines = append(lines, listLine(r.Href, detail))
	}
	return &Error{
		Code:      "export_refused",
		Message:   strings.Join(lines, "\n"),
		NextSteps: []string{"Fix the listed references in the canvas, then export again. Moving or copying files into the repository, or changing the served folders with `doan config`, needs the user's approval first"},
	}
}

func tooLarge(assets []export.Asset) *Error {
	lines := []string{fmt.Sprintf("The export would be over %s. The largest files it includes:", export.FormatSize(export.MaxBytes))}
	for _, a := range export.Largest(assets) {
		lines = append(lines, listLine(a.Path, export.FormatSize(a.Size)))
	}
	return &Error{Code: "export_too_large", Message: strings.Join(lines, "\n"), NextSteps: []string{"Make the largest files smaller or leave them out of the canvas, then export again"}}
}

// writeExport puts data at output through a temporary file in the same directory, so a failure or a competing
// reader never sees a partial page. An existing symbolic link is replaced, not followed.
func writeExport(ctx Context, output string, force bool, data []byte) *Error {
	return writeExportWith(ctx, output, force, data, (*os.File).Write)
}

func writeExportWith(ctx Context, output string, force bool, data []byte, write func(*os.File, []byte) (int, error)) *Error {
	dir := filepath.Dir(output)
	if info, err := os.Stat(dir); err != nil {
		if os.IsNotExist(err) {
			return usageError("The output directory does not exist")
		}
		return exportInternal(err)
	} else if !info.IsDir() {
		return usageError("The output directory is not a directory")
	}
	if info, err := os.Lstat(output); err == nil {
		if info.IsDir() {
			return usageError("The output path is a directory; name a file")
		}
		if !force {
			return destinationExists()
		}
	} else if !os.IsNotExist(err) {
		return exportInternal(err)
	}
	random := ctx.Random
	if random == nil {
		random = rand.Reader
	}
	var suffix [6]byte
	if _, err := io.ReadFull(random, suffix[:]); err != nil {
		return exportInternal(err)
	}
	// O_EXCL and O_NOFOLLOW: never write through something already at the temporary name. The mode goes
	// through the umask, which is the 0644 a plain redirect would give.
	temp := filepath.Join(dir, exportTempPrefix(filepath.Base(output))+hex.EncodeToString(suffix[:]))
	// Subscribe before creation so a signal cannot land between owning the file and watching it.
	signals := make(chan os.Signal, 1)
	signal.Notify(signals, os.Interrupt, syscall.SIGTERM)
	defer signal.Stop(signals)
	file, err := os.OpenFile(temp, os.O_WRONLY|os.O_CREATE|os.O_EXCL|syscallNoFollow, 0o644)
	if err != nil {
		return exportInternal(err)
	}
	var mu sync.Mutex
	owned := true
	done, stopped := make(chan struct{}), make(chan struct{})
	go func() {
		defer close(stopped)
		select {
		case sig := <-signals:
			mu.Lock()
			if owned {
				if err := os.Remove(temp); err != nil && !os.IsNotExist(err) {
					fmt.Fprintln(os.Stderr, exportInternal(err).Message)
				}
			}
			os.Exit(128 + int(sig.(syscall.Signal)))
		case <-done:
		}
	}()
	defer func() {
		signal.Stop(signals)
		close(done)
		<-stopped
	}()
	_, err = write(file, data)
	if closeErr := file.Close(); err == nil {
		err = closeErr
	}
	// Publication and releasing ownership must be atomic to the signal cleanup: after rename,
	// another export may already own the same temporary name.
	mu.Lock()
	defer mu.Unlock()
	if err == nil {
		if force {
			err = os.Rename(temp, output)
		} else {
			// The check above is only a fast refusal: a file can appear at the output while the page is built and
			// written, and a rename would replace it. A link fails on any existing name.
			err = os.Link(temp, output)
			if errors.Is(err, fs.ErrExist) {
				os.Remove(temp)
				owned = false
				return destinationExists()
			}
			if err == nil {
				// Published under the output's name; the temporary name is this process's to drop.
				os.Remove(temp)
				owned = false
				return nil
			}
			// A volume without hard links (exFAT, some network shares) falls back to check-then-rename.
			if _, statErr := os.Lstat(output); statErr == nil {
				os.Remove(temp)
				owned = false
				return destinationExists()
			}
			err = os.Rename(temp, output)
		}
	}
	if err != nil {
		os.Remove(temp)
		owned = false
		return exportInternal(err)
	}
	owned = false
	return nil
}

func destinationExists() *Error {
	return &Error{Code: "destination_exists", Message: "The output file already exists", NextSteps: []string{"Ask the user, or choose another -o name. Pass --force only if the user agreed to replace that file"}}
}

// exportTempPrefix is `.<name>.doan-`, with the name cut at a character boundary so the whole temporary name
// stays inside the 255 bytes a file name may have.
func exportTempPrefix(name string) string {
	const room = 255 - len(".") - len(".doan-") - 12
	for len(name) > room || !utf8.ValidString(name) {
		name = name[:len(name)-1]
	}
	return "." + name + ".doan-"
}

// exportInternal is an internal error with the system's reason and without the path it came with: a message
// the app shows or an agent relays must hold no absolute path.
func exportInternal(err error) *Error {
	var pe *fs.PathError
	var le *os.LinkError
	switch {
	case errors.As(err, &pe):
		err = pe.Err
	case errors.As(err, &le):
		err = le.Err
	}
	return &Error{Code: "internal_error", Message: "Export failed: " + err.Error(), NextSteps: []string{"Check that the repository and the output directory are readable and writable, then export again"}}
}

// exportWebP judges the target in the file, asks the app for its image and writes it as export writes a page.
func exportWebP(ctx Context, f Flags, root, canvasPath string, model canvas.Canvas, spec exportSpec, output string) (Outcome, *Error) {
	if failure := webpTarget(model, spec.kind, spec.id, canvasPath); failure != nil {
		return Outcome{}, failure
	}
	image, failure := renderWebP(ctx, renderTarget{root: root, path: canvasPath, kind: spec.kind, id: spec.id})
	if failure != nil {
		return Outcome{}, failure
	}
	if failure := writeExport(ctx, output, f.Force, image); failure != nil {
		return Outcome{}, failure
	}
	result := map[string]any{"path": canvasPath, "output": output, "bytes": len(image), "webp": true, spec.kind: spec.id}
	return Outcome{Result: result, Text: fmt.Sprintf("Exported %s %s %s to %s as WebP (%d bytes)", canvasPath, spec.kind, spec.id, output, len(image))}, nil
}

// exportThumbnail is the project image the crumb shows: the shared file of the main checkout, which may lie outside
// root. Anything unusable leaves the initial.
func exportThumbnail(root, home string) []byte {
	shared, _, _ := thumbnail.FindRoot(root, home)
	if shared == "" {
		return nil
	}
	return export.ReadProjectThumbnail(shared)
}

func exportProjectName(root string, git *repo.GitInfo) string {
	if git != nil && git.Main != "" {
		return filepath.Base(git.Main)
	}
	return filepath.Base(root)
}
