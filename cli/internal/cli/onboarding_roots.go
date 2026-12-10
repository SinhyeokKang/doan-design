package cli

import (
	"encoding/json"
	"errors"
	"maps"
	"path/filepath"
	"strings"
)

var malformedOnboardingRequest = internal(errors.New("Doan rejected the request as malformed"))

// An old app rejects the new optional field at its schema. Confirm it rejects a read with that field too
// before retrying a write, preserving its request ID and every argument that carries consent.
func callProjectAware(ctx Context, request map[string]any) (map[string]any, *Error) {
	call := func(r map[string]any) (map[string]any, *Error) {
		reply, failure, _ := callOnboarding(ctx, r, ctx.Now().Add(activeTimeout))
		return reply, failure
	}
	reply, failure := call(request)
	if failure != malformedOnboardingRequest || request["includeRoots"] != true {
		return reply, failure
	}
	if request["op"] != "status" {
		probe := map[string]any{"v": 2, "op": "status", "sessionId": request["sessionId"], "includeRoots": true}
		if _, unsupported := call(probe); unsupported != malformedOnboardingRequest {
			return nil, failure
		}
	}
	legacy := maps.Clone(request)
	delete(legacy, "includeRoots")
	return call(legacy)
}

func replyOperations(reply map[string]any) []map[string]any {
	result, _ := reply["result"].(map[string]any)
	if op, ok := result["operation"].(map[string]any); ok {
		return []map[string]any{op}
	}
	rows, _ := result["operations"].([]any)
	var operations []map[string]any
	for _, row := range rows {
		if op, ok := row.(map[string]any); ok {
			operations = append(operations, op)
		}
	}
	return operations
}

func rootLists(operation map[string]any) []map[string]any {
	if project, ok := operation["project"].(map[string]any); ok {
		return []map[string]any{project}
	}
	inspection, _ := operation["inspection"].(map[string]any)
	candidates, _ := inspection["candidates"].([]any)
	var lists []map[string]any
	for _, c := range candidates {
		if row, ok := c.(map[string]any); ok {
			lists = append(lists, row)
		}
	}
	return lists
}

// A page is part of the settled operation the first answer named. A changed identity or stalled cursor
// must not turn a partial list into a successful inspection.
func collectRootPages(ctx Context, request, reply map[string]any) *Error {
	for _, op := range replyOperations(reply) {
		for index, list := range rootLists(op) {
			for list["nextRootOffset"] != nil {
				if failure := appendRootPage(ctx, request["sessionId"], op, list, index); failure != nil {
					return failure
				}
			}
		}
	}
	return nil
}

func appendRootPage(ctx Context, sessionID any, op, list map[string]any, index int) *Error {
	const maxRows = 65 // One picked root and the CLI's 64 descendants.
	invalid := internal(errors.New("Doan sent an inconsistent project roots page"))
	roots := list["roots"].([]any)
	cursor := list["nextRootOffset"].(json.Number)
	offset, err := cursor.Int64()
	if err != nil || int64(len(roots)) != offset || offset >= maxRows {
		return invalid
	}
	next := map[string]any{"v": 2, "op": "status", "sessionId": sessionID, "operationId": op["operationId"], "includeRoots": true, "rootsOffset": offset}
	response, failure, _ := callOnboarding(ctx, next, ctx.Now().Add(activeTimeout))
	if failure != nil {
		return failure
	}
	if response["result"].(map[string]any)["sessionId"] != sessionID {
		return invalid
	}
	ops := replyOperations(response)
	if len(ops) != 1 || ops[0]["operationId"] != op["operationId"] || ops[0]["requestId"] != op["requestId"] || ops[0]["kind"] != op["kind"] {
		return invalid
	}
	inspection, _ := op["inspection"].(map[string]any)
	pageInspection, _ := ops[0]["inspection"].(map[string]any)
	if inspection["inspectionId"] != pageInspection["inspectionId"] {
		return invalid
	}
	lists := rootLists(ops[0])
	if index >= len(lists) {
		return invalid
	}
	part := lists[index]
	if part["path"] != list["path"] || part["root"] != list["root"] || part["worktreeRoot"] != list["worktreeRoot"] {
		return invalid
	}
	items, _ := part["roots"].([]any)
	if len(items) == 0 || len(roots)+len(items) > maxRows {
		return invalid
	}
	list["roots"] = append(roots, items...)
	delete(list, "nextRootOffset")
	if end, ok := part["nextRootOffset"]; ok {
		list["nextRootOffset"] = end
	}
	return nil
}

// Human output keeps the operation and absolute selection IDs. Only its list rows use repository-relative display text.
func formatTerminalRoots(reply map[string]any, jsonOutput bool) {
	disclose := reply["op"] == "project_inspect" || reply["op"] == "status"
	for _, op := range replyOperations(reply) {
		for _, list := range rootLists(op) {
			tree, hasTree := list["worktreeRoot"].(string)
			rows, hasRows := list["roots"].([]any)
			if disclose && op["kind"] == "project_inspect" && op["state"] == "succeeded" && len(rows) > 0 {
				list["guidance"] = "Before calling doan onboarding project select for this group, tell the user each project’s repository-relative path, whether it is already added, and any configuration error. Send the list now, even if the user already approved registration."
			}
			if jsonOutput || !hasTree || !hasRows {
				continue
			}
			labels := make([]string, 0, len(rows))
			for _, item := range rows {
				row := item.(map[string]any)
				path := row["path"].(string)
				label, err := filepath.Rel(tree, path)
				if err != nil || label == ".." || strings.HasPrefix(label, ".."+string(filepath.Separator)) {
					label = path
				} else {
					label = filepath.ToSlash(label)
				}
				if row["registered"] == true {
					if op["kind"] == "project_inspect" {
						label += " (Already added)"
					} else {
						label += " (Added)"
					}
				}
				if row["code"] != nil {
					label += " (Config error)"
				}
				labels = append(labels, label)
			}
			list["roots"] = labels
		}
	}
}
