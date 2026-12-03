package cli

import "time"

const busyWait = 30 * time.Second

func earlierDeadline(a, b time.Time) time.Time {
	if a.Before(b) {
		return a
	}
	return b
}

func busyRetry(ctx Context, commandEnd time.Time, run func(time.Time) (map[string]any, *Error)) (map[string]any, *Error) {
	end := earlierDeadline(commandEnd, ctx.Now().Add(busyWait))
	for {
		deadline := ctx.Now().Add(activeTimeout)
		if deadline.After(end) {
			deadline = end
		}
		result, e := run(deadline)
		if e == nil || e.Code != "busy" {
			return result, e
		}
		left := end.Sub(ctx.Now())
		if left <= 0 {
			return nil, e
		}
		ctx.Sleep(min(renderPoll, left))
		if !ctx.Now().Before(end) {
			return nil, e
		}
	}
}
