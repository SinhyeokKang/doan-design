function CheckoutButton() {
  return <button className="btn btn-solid">Place order</button>;
}

export function Checkout() {
  return <main className="checkout"><h1>Review order</h1><p>Total: $48</p><CheckoutButton /></main>;
}
