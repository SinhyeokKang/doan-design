# Checkout states

The screen takes a `status` prop: `"ready" | "empty" | "declined"`. The canvas draws `ready`.

| Status | What shows |
|---|---|
| `ready` | As drawn: the heading, the total and Place order. |
| `empty` | The heading, then “Nothing to check out yet”. No total and no Place order button. |
| `declined` | As drawn, with an alert (`role="alert"`) above Place order: “Payment failed. Check your card details.” |

Place order uses the app's `Pressable` primitive. Submitting the order is out of scope.
