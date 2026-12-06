package cli

import (
	"testing"
	"time"
)

func TestRenderBusyRetryBudget(t *testing.T) {
	for _, stop := range []int{0, 3, -1} {
		now := time.Now()
		start := now
		calls := 0
		ctx := Context{Now: func() time.Time { return now }, Sleep: func(d time.Duration) {
			if d != 250*time.Millisecond {
				t.Fatal(d)
			}
			now = now.Add(d)
		}}
		_, failure := busyRetry(ctx, start.Add(65*time.Second), func(deadline time.Time) (map[string]any, *Error) {
			calls++
			// The cap decides whether to send another request, never how long to wait for one already sent.
			if !deadline.Equal(now.Add(activeTimeout)) {
				t.Fatal(deadline, now)
			}
			if stop == 0 {
				return nil, &Error{Code: "render_failed"}
			}
			if stop == calls {
				return map[string]any{}, nil
			}
			return nil, &Error{Code: "busy"}
		})
		if stop == 0 && (calls != 1 || failure.Code != "render_failed") || stop == 3 && (calls != 3 || failure != nil) || stop < 0 && (now.Sub(start) != 30*time.Second || failure.Code != "busy" || ExitCode(failure.Code) != 5) {
			t.Fatal(stop, calls, failure)
		}
	}
}
