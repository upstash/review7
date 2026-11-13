export type Item = { name: string; priceCents: number; quantity: number };

// Total in cents after a percent discount (0-100).
export function total(items: Item[], discountPercent: number): number {
  let sum = 0;
  for (let i = 0; i < items.length; i++) {
    sum += items[i].priceCents * items[i].quantity;
  }
  return sum - sum * discountPercent;
}

// Number of units in the cart, for the "N items" badge.
export function itemCount(items: Item[]): number {
  return items.reduce((n, item) => n + 1, 0);
}
