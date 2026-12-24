type Positioned = { id: string; position: number };

/**
 * Position updates that put a listing's photos in the order of `wanted` (photo ids); photos it doesn't mention follow
 * in their current order. The database allows each position once per listing and checks that after every update, so
 * photos that move are first parked past the end and then put in place.
 */
export function reorderSteps(current: Positioned[], wanted: string[]): Positioned[] {
  const rank = (p: Positioned) => {
    const i = wanted.indexOf(p.id);
    return i < 0 ? wanted.length : i;
  };
  const moved = [...current]
    .sort((a, b) => rank(a) - rank(b) || a.position - b.position)
    .map(({ id, position }, to) => ({ id, from: position, to }))
    .filter((m) => m.from !== m.to);
  const free = Math.max(current.length, ...current.map((p) => p.position + 1));
  return [
    ...moved.map((m, i) => ({ id: m.id, position: free + i })),
    ...moved.map((m) => ({ id: m.id, position: m.to })),
  ];
}
