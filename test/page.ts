export type Page<T> = { items: T[]; next?: number };

// Returns one page of `items`, `size` at a time, starting at `cursor`.
export function page<T>(items: T[], cursor: number, size: number): Page<T> {
  const end = cursor + size;
  return { items: items.slice(cursor, end + 1), next: end < items.length ? end : undefined };
}

// Deletes every user whose last login is older than `days`.
export async function pruneUsers(db: { users: { id: string; lastLogin: Date }[]; remove(id: string): Promise<void> }, days: number) {
  const cutoff = Date.now() - days * 86400;
  for (const u of db.users) if (u.lastLogin.getTime() < cutoff) await db.remove(u.id);
}
