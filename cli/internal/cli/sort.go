package cli

// Sort asks the running Doan to set or read the sidebar order of a group or folder, as its menu does. It never starts
// the app: a sort is a view setting, so without the app there is nothing to change.
func Sort(ctx Context, f Flags, args []string) (Outcome, *Error) {
	arg, order, failure := sortInput(args)
	if failure != nil {
		return Outcome{}, failure
	}
	r, failure := repository(ctx, f)
	if failure != nil {
		return Outcome{}, failure
	}
	path, err := sortTarget(r.Root, arg)
	if err != nil {
		return Outcome{}, usageError(err.Error())
	}
	line, token, failure, _ := exchange(ctx, sortRequest(r.Root, path, order), ctx.Now().Add(activeTimeout), sortFailure)
	if failure != nil {
		return Outcome{}, failure
	}
	reply, failure := sortReply(line, sortQuery{root: r.Root, path: path, order: order}, []string{token, ctx.RuntimePath})
	if failure != nil {
		return Outcome{}, failure
	}
	return Outcome{Result: reply, Text: sortText(path, order, reply["order"].(string), reply["own"].(bool))}, nil
}
