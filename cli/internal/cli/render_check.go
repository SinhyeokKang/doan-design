package cli

import (
	"fmt"
	"strings"
	"time"
)

const renderHelp = `Usage: doan render <canvas path> (--frame <id> | --element <doan-id>) [--prototype [--viewport <W>x<H>]] [--repo <path>] [--json]
Render a listed frame or element as PNG tiles in the temporary directory. Doan must be running.
A frame or element whose 2x image fits one 1932 px tile renders at 2x, otherwise at 1x. Sizes are PNG pixels; scale gives PNG pixels per CSS pixel.
Use --prototype with a marked frame to render its first state. The viewport defaults to the marked size.
`
const playHelp = `Usage: doan play open <canvas path> --frame <id> [--viewport <W>x<H>] [--repo <path>] [--json]
  doan play <session> click <selector> [--render]
  doan play <session> type <selector> <text> [--render]
  doan play <session> key <key> [--render]
  doan play <session> hover <selector> [--render]
  doan play <session> scroll [<selector>] --dx <n> --dy <n> [--render]
  doan play <session> viewport <W>x<H> [--render]
  doan play <session> render
  doan play <session> close
Each command accepts --json. --render returns PNG tiles after the action.
Pass a selector or text as one argument. Put flags before -- and dash-prefixed arguments after it.
Keys: Enter, Escape, Tab, Shift+Tab, Backspace, Space, ArrowUp, ArrowDown, ArrowLeft, ArrowRight, Home, End, PageUp, PageDown.
Scroll deltas range from -10000 to 10000. Each viewport side ranges from 1 to 8191 CSS pixels.
The session reads the canvas again only on link navigation. After editing the canvas, reopen the session with doan play open.
`

func runRenderCheck(ctx Context, command string, f Flags, args []string) (Outcome, *Error) {
	var spec checkSpec
	var e *Error
	if command == "render" {
		spec, e = parseRenderArgs(args, f, false)
	} else {
		spec, e = parsePlayArgs(args, f)
	}
	if e != nil {
		return Outcome{}, e
	}
	v := 11
	if spec.op == "render-start" {
		v = 13
	}
	req := map[string]any{"v": v, "op": spec.op, "session": spec.session}
	if spec.op == "render-start" || spec.op == "play-open" {
		req, e = spec.targetRequest(ctx, f)
		if e != nil {
			return Outcome{}, e
		}
		req["v"] = v
	} else if spec.action != nil {
		req["action"] = spec.action
	}
	ctx.RuntimePath, e = runtimePath()
	if e != nil {
		return Outcome{}, e
	}
	base, err := renderBase()
	if err != nil {
		return Outcome{}, internal(err)
	}
	if err = pruneRenderDirs(base, ctx.Now()); err != nil {
		return Outcome{}, internal(err)
	}
	client := checkClient{ctx: ctx, command: command, end: ctx.Now().Add(busyWait + renderWait), v: v}
	if spec.op == "play-close" {
		_, e := busyRetry(ctx, client.end, func(deadline time.Time) (map[string]any, *Error) { return client.ask(req, spec.op, deadline) })
		if e != nil {
			return Outcome{}, e
		}
		return Outcome{Result: map[string]any{"closed": true}}, nil
	}
	result, id, e := client.job(req)
	if e == earlierCheckApp {
		client.v, req["v"] = 11, 11
		result, id, e = client.job(req)
	}
	if e != nil {
		return Outcome{}, e
	}
	switch spec.op {
	case "play-open":
		return Outcome{Result: result}, nil
	case "play-act":
		if !spec.render {
			return Outcome{Result: result}, nil
		}
	}
	image := result
	target := spec.id
	if spec.render {
		target = result["frame"].(string)
		client.command = "play " + spec.session + " render"
		image, id, e = client.job(map[string]any{"v": 11, "op": "play-render", "session": spec.session})
		if e != nil {
			return Outcome{}, afterPlayAction(spec.session, e)
		}
	}
	if spec.prototype && (checkNumber(image, "width") != int64(spec.width) || checkNumber(image, "height") != int64(spec.height)) {
		return Outcome{}, internal(fmt.Errorf("Doan returned a prototype image with dimensions different from the requested %dx%d viewport", spec.width, spec.height))
	}
	if target == "" {
		target = spec.session
	}
	tiles, e := client.writeTiles(base, target, id, image)
	if e != nil {
		if spec.render {
			return Outcome{}, afterPlayAction(spec.session, e)
		}
		return Outcome{}, e
	}
	if spec.op == "play-act" {
		result["tiles"] = tiles
		return Outcome{Result: result}, nil
	}
	result = map[string]any{"tiles": tiles, "width": image["width"], "height": image["height"]}
	out := Outcome{Result: result}
	if spec.op == "render-start" {
		// A v11 reply carries no scale: an earlier app renders at 1×.
		scale := max(checkNumber(image, "scale"), 1)
		result["target"] = map[string]string{spec.kind: spec.id}
		result["prototype"] = spec.prototype
		result["scale"] = scale
		noun := "tiles"
		if len(tiles) == 1 {
			noun = "tile"
		}
		var text strings.Builder
		fmt.Fprintf(&text, "Rendered %s %s %s (%sx%s px at %dx, %d %s)", spec.path, spec.kind, spec.id, image["width"], image["height"], scale, len(tiles), noun)
		for _, tile := range tiles {
			fmt.Fprintf(&text, "\n%s (%d, %d)", tile.Path, tile.X, tile.Y)
		}
		out.Text = text.String()
	}
	return out, nil
}

func afterPlayAction(session string, e *Error) *Error {
	if e.Code == "session_not_found" {
		return &Error{Code: e.Code, Message: "The play action succeeded. The session is gone, so its last state cannot be captured.", NextSteps: []string{"Open a new session with doan play open"}}
	}
	steps := []string{"To retry the image only, run `doan play " + session + " render`"}
	switch e.Code {
	case "app_not_running", "app_protocol_mismatch":
		steps = append(steps, e.NextSteps...)
	}
	return &Error{Code: e.Code, Message: "The play action succeeded, but the render failed. " + e.Message, NextSteps: steps}
}

func (c checkClient) job(req map[string]any) (map[string]any, string, *Error) {
	op := req["op"].(string)
	var id string
	result, e := busyRetry(c.ctx, c.end, func(deadline time.Time) (map[string]any, *Error) {
		started, e := c.ask(req, op, deadline)
		if e != nil {
			return nil, e
		}
		id = started["requestId"].(string)
		var result map[string]any
		_, e = awaitRenderUntil(earlierDeadline(c.ctx.Now().Add(renderWait), c.end), c.ctx.Now, c.ctx.Sleep, func(deadline time.Time) (renderAnswer, *Error) {
			reply, e := c.ask(map[string]any{"v": c.v, "op": "status", "requestId": id}, op, deadline)
			if e != nil {
				return renderAnswer{}, e
			}
			if reply["state"] == "pending" {
				return renderAnswer{}, nil
			}
			delete(reply, "state")
			delete(reply, "ok")
			delete(reply, "v")
			result = reply
			return renderAnswer{done: true}, nil
		})
		if e != nil && e.Code == "render_failed" {
			e = c.failure(e.Code, e.Message)
		}
		return result, e
	})
	return result, id, e
}
