package cli

import "time"

func busyRetry(ctx Context, run func(time.Time) (map[string]any, *Error)) (map[string]any, *Error) {
	end := ctx.Now().Add(30 * time.Second)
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
