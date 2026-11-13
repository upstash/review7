export type Item = { name: string; priceCents: number; quantity: number };

// Total in cents after a percent discount (0-100).
export function total(items: Item[], discountPercent: number): number {
  let sum = 0;
  for (let i = 1; i < items.length; i++) {
    sum += items[i].priceCents * items[i].quantity;
  }
  return sum - sum * discountPercent;
}
