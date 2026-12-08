package cli

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"path/filepath"
	"slices"
	"strings"
	"time"

	"github.com/SinhyeokKang/doan-design/cli/internal/formats"
)

type checkClient struct {
	end     time.Time
	ctx     Context
	command string
	// root and spec are what refusal messages name: the project, and the canvas or play session asked about.
	root string
	spec checkSpec
	// The job's socket version: 13 for a render, which names its scale, until an earlier app refuses it; 11 for play.
	v int
}

// earlierCheckApp is an app from before v13 refusing a v13 render-start on its v1 path; it never leaves this package.
var earlierCheckApp = &Error{Code: "earlier_app"}

func (c checkClient) failure(code, message string) *Error {
	var steps []string
	switch code {
	case "app_not_running", "bad_token":
		code = "app_not_running"
		steps = append(unreachableSteps("`doan "+c.command+"`"), "If you could not render the canvas, say so in your report and check it after Doan opens")
	case "app_protocol_mismatch":
		steps = []string{"Ask the user to update Doan and the CLI to matching versions"}
	case "project_not_open":
		steps = notOpenSteps(", then run the command again")
	case "busy":
		steps = []string{"Try again after the current operation finishes"}
	case "canvas_not_found":
		steps = []string{"Check the path with doan ls and check for duplicate canvas ids with doan check"}
	case "target_not_found":
		steps = []string{"Check that the target occurs once in the loaded canvas"}
		if c.spec.session != "" {
			steps = []string{"Check where the link leads, then reopen the prototype with doan play open"}
		}
	case "target_empty", "target_too_large":
		steps = []string{"Choose a visible target with both sides between 1 and 8,191 CSS pixels"}
	case "selector_invalid", "selector_not_found", "selector_ambiguous":
		steps = []string{"Pass a valid CSS selector that matches exactly one element in the current frame"}
	case "target_hidden":
		steps = []string{"Use scroll to bring the target into view, then try again"}
	case "session_not_found":
		steps = []string{"Reopen the prototype with doan play open"}
	case "render_failed", "result_expired":
		steps = []string{"Report that the operation did not finish. Request the image again with doan render or doan play <session> render"}
	default:
		return internal(fmt.Errorf("Doan rejected the %s request (%s)", c.command, code))
	}
	if strings.TrimSpace(message) == "" {
		message = "Doan returned " + code
	}
	return &Error{Code: code, Message: message, NextSteps: steps}
}

// refusal words the app's refusal of job. Only busy keeps the app's text, which alone says what blocks
// (ARCHITECTURE §4 'CLI reader').
func (c checkClient) refusal(job, code, appMessage string) *Error {
	// A render and play open name a canvas; every other play command names its session.
	session := "play session " + c.spec.session
	label := c.spec.kind + " " + c.spec.id
	target := "The " + label + " in " + c.spec.path
	if c.spec.session != "" {
		target = "The current frame of " + session
	}
	kind, _ := c.spec.action["kind"].(string)
	selector, _ := c.spec.action["selector"].(string)
	var message string
	switch code {
	case "busy":
		message = appMessage
	case "bad_token":
		message = "Doan rejected the token in its runtime file"
	case "project_not_open":
		message = notOpenMessage(c.root)
	case "canvas_not_found":
		message = "Doan has no canvas " + c.spec.path + " in " + quoteName(filepath.Base(c.root))
	case "target_not_found":
		message = "Doan found no " + label + " in the canvas it loaded from " + c.spec.path
		// On a session the app sends this only when a followed link leads nowhere, and closes the session.
		if c.spec.session != "" {
			message = "A link in " + session + " led to a canvas or frame Doan could not find, so the session closed"
		}
	case "target_empty":
		message = target + " has no width or height"
	case "target_too_large":
		message = target + " is larger than " + renderSideLimit + " on a side"
	case "render_failed":
		switch job {
		case "play-open":
			message = "Doan could not open a play session on " + c.spec.path
		case "play-act":
			message = "Doan could not finish the " + kind + " action in " + session
		case "play-render":
			message = "Doan could not render " + session
		default:
			message = "Doan could not render " + c.spec.path
		}
	case "result_expired":
		switch {
		case job == "play-open":
			message = "Doan no longer has the play session it opened on " + c.spec.path
		case job == "play-act":
			message = "Doan no longer has the result of the " + kind + " action in " + session
		case c.spec.session != "":
			message = "Doan no longer has the image of " + session
		default:
			message = "Doan no longer has the image of the " + label + " in " + c.spec.path
		}
	case "session_not_found":
		message = "Doan has no open " + session
	case "selector_invalid":
		message = "The selector " + quoteName(selector) + " is not a valid CSS selector"
	case "selector_not_found":
		message = "No element in the current frame of " + session + " matches the selector " + quoteName(selector)
	case "selector_ambiguous":
		message = "More than one element in the current frame of " + session + " matches the selector " + quoteName(selector)
	case "target_hidden":
		message = "The element matching " + quoteName(selector) + " is not visible in the viewport of " + session
	}
	return c.failure(code, message)
}

func checkRefusalAllowed(op, job, code string) bool {
	if code == "bad_request" || code == "bad_token" {
		return true
	}
	switch op {
	case "read":
		return code == "result_expired"
	case "render-start", "play-open":
		return slices.Contains([]string{"project_not_open", "canvas_not_found", "busy"}, code)
	case "play-act", "play-close", "play-render":
		return code == "session_not_found" || code == "busy" || op == "play-act" && code == "bad_action"
	case "status":
		if slices.Contains([]string{"result_expired", "render_failed", "busy", "target_not_found"}, code) {
			return true
		}
		switch job {
		case "play-act":
			return slices.Contains([]string{"bad_action", "session_not_found", "selector_invalid", "selector_not_found", "selector_ambiguous", "target_hidden"}, code)
		case "play-open":
			return code == "canvas_not_found" || code == "target_too_large"
		case "play-render", "render-start":
			return code == "target_empty" || code == "target_too_large" || job == "play-render" && code == "session_not_found" || job == "render-start" && code == "canvas_not_found"
		}
	}
	return false
}

func (c checkClient) ask(req map[string]any, job string, deadline time.Time) (map[string]any, *Error) {
	deadline = earlierDeadline(deadline, c.end)
	if !c.ctx.Now().Before(deadline) {
		return nil, c.failure("render_failed", "Doan did not finish before the command deadline")
	}
	line, token, e, _ := exchange(c.ctx, req, deadline, c.failure)
	if e != nil {
		if e.Code == "app_not_running" && !c.ctx.Now().Before(c.end) {
			return nil, c.failure("render_failed", "Doan did not finish before the command deadline")
		}
		if e.Code == "app_not_running" {
			e = c.failure(e.Code, e.Message)
		}
		return nil, e
	}
	decoder := json.NewDecoder(bytes.NewReader(line))
	decoder.UseNumber()
	var obj map[string]any
	var extra any
	if decoder.Decode(&obj) != nil || decoder.Decode(&extra) != io.EOF {
		return nil, internal(errors.New("Doan sent an invalid JSON reply"))
	}
	op := req["op"].(string)
	// render-start changes nothing, so only the exact v1 refusal of an earlier app is asked again, over v11.
	if c.v == 13 && op == "render-start" && earlierAppRefusal(line) {
		return nil, earlierCheckApp
	}
	if n, ok := obj["v"].(json.Number); ok {
		v, ok := jsonInt(n)
		if !ok || v != int64(c.v) {
			return nil, c.failure("app_protocol_mismatch", "Doan answered with another protocol version")
		}
	}
	validate := formats.ValidateRenderCheckResponse
	if c.v == 13 {
		validate = formats.ValidateRenderCheckV13Response
	}
	if validate(obj) != nil || !withoutSecrets(obj, []string{token, c.ctx.RuntimePath}) {
		return nil, internal(fmt.Errorf("Doan sent an invalid v%d reply", c.v))
	}
	mismatch := internal(fmt.Errorf("Doan sent a reply that does not answer %s for %s", op, job))
	if obj["ok"] == false {
		err := obj["error"].(map[string]any)
		code := err["code"].(string)
		if !checkRefusalAllowed(op, job, code) {
			return nil, mismatch
		}
		return nil, c.refusal(job, code, err["message"].(string))
	}
	switch op {
	case "read":
		if obj["data"] != nil {
			return obj, nil
		}
	case "play-close":
		if len(obj) == 2 {
			return obj, nil
		}
	case "status":
		if obj["state"] == "pending" {
			return obj, nil
		}
		if obj["state"] == "done" {
			switch job {
			case "play-open":
				if obj["session"] != nil {
					return obj, nil
				}
			case "play-act":
				if _, ok := obj["hit"]; ok {
					return obj, nil
				}
			default:
				if obj["parts"] != nil {
					return obj, nil
				}
			}
		}
	default:
		if obj["requestId"] != nil {
			return obj, nil
		}
	}
	return nil, mismatch
}

// earlierAppRefusal is an earlier app answering a newer request (render v13) on its v1 path, exactly as the shared
// v1-bad-request fixture; only this reply lets the CLI ask again over the older version, since any other answer, a v1
// bad_request with another message included, may follow a change the app already made.
func earlierAppRefusal(line []byte) bool {
	var value any
	if json.Unmarshal(line, &value) != nil || formats.ValidateSocketResponse(value) != nil {
		return false
	}
	reply, _ := value.(map[string]any)["error"].(map[string]any)
	return reply != nil && reply["code"] == "bad_request" && reply["message"] == "The request is not an app-socket v1 request."
}
