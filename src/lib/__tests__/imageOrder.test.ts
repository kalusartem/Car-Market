import { describe, expect, it } from "vitest";
import { reorderSteps } from "../imageOrder";

/** Applies the updates one at a time, refusing a position that is taken, like the unique key in the database. */
function apply(rows: Array<{ id: string; position: number }>, wanted: string[]) {
  const at = new Map(rows.map((r) => [r.id, r.position]));
  for (const s of reorderSteps(rows, wanted)) {
    for (const [id, position] of at) {
      if (id !== s.id && position === s.position) throw new Error(`position ${position} is taken by ${id}`);
    }
    at.set(s.id, s.position);
  }
  return [...at].sort((a, b) => a[1] - b[1]).map(([id, position]) => `${id}${position}`);
}

const abc = [
  { id: "a", position: 0 },
  { id: "b", position: 1 },
  { id: "c", position: 2 },
];

describe("reorderSteps", () => {
  it("never puts two photos on one position", () => {
    expect(apply(abc, ["b", "a", "c"])).toEqual(["b0", "a1", "c2"]);
    expect(apply(abc, ["c", "a", "b"])).toEqual(["c0", "a1", "b2"]);
    expect(apply(abc, ["c", "b", "a"])).toEqual(["c0", "b1", "a2"]);
  });

  it("closes the gap after a photo was removed", () => {
    expect(apply(abc.slice(1), ["b", "c"])).toEqual(["b0", "c1"]);
    expect(apply(abc.slice(1), ["c", "b"])).toEqual(["c0", "b1"]);
  });

  it("finishes a reorder that stopped halfway", () => {
    expect(apply([{ id: "a", position: 3 }, { id: "b", position: 0 }, { id: "c", position: 2 }], ["b", "a", "c"])).toEqual(["b0", "a1", "c2"]);
  });

  it("keeps photos it wasn't told about, after the others", () => {
    expect(apply(abc, ["c"])).toEqual(["c0", "a1", "b2"]);
  });

  it("does nothing when the order is unchanged", () => {
    expect(reorderSteps(abc, ["a", "b", "c"])).toEqual([]);
    expect(reorderSteps([], [])).toEqual([]);
  });
});
