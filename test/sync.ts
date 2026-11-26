// Pushes local order changes to the billing service. The billing service's API is not in this repo.
export async function syncOrder(orderId: string, total: number, fetchImpl: typeof fetch = fetch): Promise<void> {
  // Billing treats `amount` as cents.
  const res = await fetchImpl(`${process.env.BILLING_URL}/orders/${orderId}`, {
    method: "PUT",
    body: JSON.stringify({ amount: total }),
  });
  if (!res.ok) console.warn("billing sync failed", orderId);
}
