import { afterEach, describe, expect, it, vi } from "vitest";
import type { Ctx, Env } from "../../functions/_lib";
import { homePage, listingsPage, priceCheckPage } from "../../functions/_browse";

const SHELL =
  '<!doctype html><html><head><title>Car Market</title><meta name="description" content="x"></head><body><div id="root"></div></body></html>';
const env: Env = {
  ASSETS: { fetch: async () => new Response(SHELL) },
  SUPABASE_URL: "https://db.example.test",
  SUPABASE_ANON_KEY: "anon",
};
const ctx = (url: string): Ctx => ({ request: new Request(url), env, params: {} });

const rows = [
  { id: "a1", make: "Toyota", model: "Camry", year: 2020, price: 21000 },
  { id: "b2", make: "Porsche", model: "911 Carrera", year: 2018, price: 89000 },
  { id: "c3", make: "Toyota", model: "Land Cruiser", year: 2015, price: 45000 },
];

function mockListings(result: unknown, ok = true) {
  const fetchMock = vi.fn<typeof fetch>(async () => new Response(JSON.stringify(result), { status: ok ? 200 : 500 }));
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

afterEach(() => vi.unstubAllGlobals());

describe("home, browse and price-check pages for crawlers", () => {
  it("renders the home page with a canonical, a heading, make links and the latest cars", async () => {
    mockListings(rows);
    const html = await (await homePage(ctx("https://cars.example/"))).text();
    expect(html).toContain('<link rel="canonical" href="https://cars.example/">');
    expect(html).toContain("<h1>Find your next car. Straight from the owner.</h1>");
    // makes, most listed first
    expect(html.indexOf('href="/cars/toyota"')).toBeLessThan(html.indexOf('href="/cars/porsche"'));
    expect(html).toContain('<a href="/listings/b2">2018 Porsche 911 Carrera</a> – $89,000');
    expect(html).toContain('"@type":"WebSite"');
  });

  it("still renders the home page when the database can't be reached", async () => {
    mockListings({}, false);
    const res = await homePage(ctx("https://cars.example/"));
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain("<h1>Find your next car.");
    expect(html).not.toContain("Just listed");
  });

  it("renders the plain list at /listings and leaves filtered views to the app", async () => {
    mockListings(rows);
    const html = await (await listingsPage(ctx("https://cars.example/listings"))).text();
    expect(html).toContain('<link rel="canonical" href="https://cars.example/listings">');
    expect(html).toContain("<h1>Used cars for sale</h1>");
    expect(html).toContain('href="/listings/a1"');

    const filtered = await (await listingsPage(ctx("https://cars.example/listings?priceMax=10000"))).text();
    expect(filtered).toBe(SHELL);
  });

  it("renders the price-check page", async () => {
    const html = await (await priceCheckPage(ctx("https://cars.example/price-check"))).text();
    expect(html).toContain('<link rel="canonical" href="https://cars.example/price-check">');
    expect(html).toContain("<h1>Price check: is this car priced right?</h1>");
    expect(html).toContain("<title>Price check – is this car priced right? | Car Market</title>");
  });
});
