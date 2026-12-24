import { afterEach, describe, expect, it, vi } from "vitest";
import { reviewListing } from "../review";

vi.mock("../supabase", async () => {
  const { createClient } = await import("@supabase/supabase-js");
  return { supabase: createClient("https://db.example.test", "anon") };
});

/** Answers every update with these rows and records which listing it asked for. */
function mockUpdate(rows: unknown[]) {
  const requests: URLSearchParams[] = [];
  vi.stubGlobal("fetch", vi.fn<typeof fetch>(async (input) => {
    requests.push(new URL(String(input)).searchParams);
    return new Response(JSON.stringify(rows), { status: 200 });
  }));
  return requests;
}

const listing = { id: "car-1", submitted_at: "2026-11-01T10:00:05.123456+00:00" };

afterEach(() => vi.unstubAllGlobals());

describe("reviewListing", () => {
  it("only decides on the version the admin has seen", async () => {
    const requests = mockUpdate([{ status: "approved" }]);
    await reviewListing(listing, "approved");
    expect(requests[0].get("id")).toBe("eq.car-1");
    expect(requests[0].get("submitted_at")).toBe("eq.2026-11-01T10:00:05.123456+00:00");
  });

  it("says so when the seller has changed the listing since", async () => {
    mockUpdate([]);
    await expect(reviewListing(listing, "approved")).rejects.toThrow("changed or deleted");
  });

  it("reports a decision the database ignored", async () => {
    mockUpdate([{ status: "pending" }]);
    await expect(reviewListing(listing, "approved")).rejects.toThrow("Only admins");
  });
});
