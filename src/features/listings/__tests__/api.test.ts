import { afterEach, describe, expect, it, vi } from "vitest";
import { fetchListings, PAGE_SIZE } from "../api";
import { parseFilters } from "../filters";

vi.mock("../../../lib/supabase", async () => {
  const { createClient } = await import("@supabase/supabase-js");
  return { supabase: createClient("https://db.example.test", "anon") };
});
vi.mock("../../../lib/features", () => ({ listingReviewEnabled: async () => true }));

/** A listings table with `total` cars that pages like PostgREST does. */
function mockTable(total: number) {
  const requests: URLSearchParams[] = [];
  vi.stubGlobal("fetch", vi.fn<typeof fetch>(async (input) => {
    const params = new URL(String(input)).searchParams;
    requests.push(params);
    const offset = Number(params.get("offset"));
    if (offset > total) {
      return new Response(JSON.stringify({ code: "PGRST103", message: "Requested range not satisfiable" }), { status: 416 });
    }
    const rows = Array.from({ length: Math.min(PAGE_SIZE, total - offset) }, (_, i) => ({ id: `car-${offset + i}` }));
    const range = rows.length ? `${offset}-${offset + rows.length - 1}` : "*";
    return new Response(JSON.stringify(rows), { status: 206, headers: { "content-range": `${range}/${total}` } });
  }));
  return requests;
}

const filters = (query: string) => parseFilters(new URLSearchParams(query));

afterEach(() => vi.unstubAllGlobals());

describe("fetchListings", () => {
  it("matches a year in the search box against the year column", async () => {
    const requests = mockTable(1);
    await fetchListings(filters("q=2021 Camry"), true);
    expect(requests[0].getAll("or")).toEqual([
      "(make.ilike.%2021%,model.ilike.%2021%,trim.ilike.%2021%,year.eq.2021)",
      "(make.ilike.%Camry%,model.ilike.%Camry%,trim.ilike.%Camry%)",
    ]);
  });

  it("breaks ties by id, so pages don't overlap", async () => {
    const requests = mockTable(1);
    await fetchListings(filters("sort=price_asc"), true);
    expect(requests[0].get("order")).toBe("price.asc,id.asc");
  });

  it("shows the last page when the requested one is past the end", async () => {
    mockTable(PAGE_SIZE + 3);
    const result = await fetchListings(filters("page=9"), true);
    expect(result.count).toBe(PAGE_SIZE + 3);
    expect(result.rows.map((r) => r.id)).toEqual([`car-${PAGE_SIZE}`, `car-${PAGE_SIZE + 1}`, `car-${PAGE_SIZE + 2}`]);
  });

  it("does so when that page would start right after the last car", async () => {
    mockTable(PAGE_SIZE);
    const result = await fetchListings(filters("page=2"), true);
    expect(result.rows).toHaveLength(PAGE_SIZE);
  });

  it("returns an empty first page when nothing matches", async () => {
    mockTable(0);
    expect(await fetchListings(filters("page=3"), true)).toMatchObject({ rows: [], count: 0 });
  });
});
