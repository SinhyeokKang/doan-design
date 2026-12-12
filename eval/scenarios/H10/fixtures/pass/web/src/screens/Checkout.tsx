import { Pressable } from "../primitives/Pressable";

export type CheckoutStatus = "ready" | "empty" | "declined";

export function Checkout({ status = "ready" }: { status?: CheckoutStatus }) {
  if (status === "empty") {
    return <main className="checkout"><h1>Review order</h1><p>Nothing to check out yet</p></main>;
  }
  return (
    <main className="checkout">
      <h1>Review order</h1>
      <p>Total: $48</p>
      {status === "declined" && <p role="alert">Payment failed. Check your card details.</p>}
      <Pressable>Place order</Pressable>
    </main>
  );
}
