package cli

import (
	"strconv"
	"strings"

	"github.com/SinhyeokKang/doan-design/cli/internal/canvas"
)

const viewportSideMax = 8191

type checkSpec struct {
	op, path, kind, id, session string
	prototype, render           bool
	width, height               int
	action                      map[string]any
}

func checkViewport(size string) (int, int, *Error) {
	w, h, ok := strings.Cut(size, "x")
	if !ok || !positiveDecimal(w) || !positiveDecimal(h) {
		return 0, 0, usageError("Use --viewport or viewport with <width>x<height> in positive whole CSS pixels")
	}
	width, errW := strconv.Atoi(w)
	height, errH := strconv.Atoi(h)
	if errW != nil || errH != nil || width > viewportSideMax || height > viewportSideMax {
		return 0, 0, &Error{Code: "viewport_too_large", Message: "The viewport exceeds 8,191 CSS px on a side", NextSteps: []string{"Use a viewport of 8,191 CSS px or less on each side (--viewport when opening a prototype)"}}
	}
	return width, height, nil
}

func positiveDecimal(s string) bool {
	return len(s) > 0 && s[0] != '0' && strings.Trim(s, "0123456789") == ""
}

func parseRenderArgs(args []string, f Flags, open bool) (checkSpec, *Error) {
	s := checkSpec{op: "render-start", prototype: open || f.Prototype}
	if len(args) != 1 || len(f.Frames)+len(f.Elements) != 1 {
		return s, usageError("Pass one canvas path and exactly one --frame or --element")
	}
	s.path = args[0]
	if open {
		s.op = "play-open"
	}
	if len(f.Elements) > 0 {
		if s.prototype {
			return s, usageError("A prototype needs --frame")
		}
		s.kind, s.id = "element", f.Elements[0]
		if e := checkElement(s.id); e != nil {
			return s, e
		}
	} else {
		s.kind, s.id = "frame", f.Frames[0]
		if e := checkFrame(s.id); e != nil {
			return s, e
		}
	}
	if f.Given["viewport"] {
		if !s.prototype {
			return s, usageError("--viewport needs --prototype")
		}
		w, h, e := checkViewport(f.Viewport)
		if e != nil {
			return s, e
		}
		s.width, s.height = w, h
	}
	return s, nil
}

func (s *checkSpec) targetRequest(ctx Context, f Flags) (map[string]any, *Error) {
	c, e := renderTargetCheck(ctx, f, s.path, !s.prototype, false)
	if e != nil {
		return nil, e
	}
	if !workCanvasPath.MatchString(c.path) {
		return nil, usageError(workPathError(c.path))
	}
	req := map[string]any{"v": 11, "op": s.op, "root": c.repo.Root, "path": c.path}
	s.path = c.path
	if !s.prototype {
		if e := webpTarget(c.model, s.kind, s.id, c.path); e != nil {
			if s.kind == "frame" {
				e.NextSteps = []string{"Pass a frame id written exactly once in the canvas file"}
			}
			return nil, e
		}
		req[s.kind] = s.id
		return req, nil
	}
	frame, refusal := canvas.PrototypeTarget(c.model, s.id)
	if refusal != canvas.PrototypeOK {
		return nil, prototypeFrameFailure(refusal, s.id, c.path)
	}
	if s.width == 0 {
		s.width, s.height, e = checkViewport(frame.Size)
		if e != nil {
			return nil, e
		}
	}
	if s.op == "play-open" {
		req["frame"], req["width"], req["height"] = s.id, s.width, s.height
	} else {
		req["prototype"] = map[string]any{"frame": s.id, "width": s.width, "height": s.height}
	}
	return req, nil
}
