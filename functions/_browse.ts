// The home, browse and price-check pages, rendered at the edge like the make/model and listing pages, so crawlers
// that don't run JavaScript see a heading, text and links instead of an empty #root.
import { slugify } from "../src/lib/format";
import { escapeHtml as a } from "../src/lib/listingSeo";
import { loadShell, renderShell, rest, staticBody, type Ctx } from "./_lib";

type Row = { id: string; make: string; model: string; year: number | null; price: number | string };

const latest = (env: Ctx["env"], limit: number) =>
  rest<Row[]>(env, `listings?is_active=eq.true&select=id,make,model,year,price&order=created_at.desc&limit=${limit}`);

const listingItems = (rows: Row[]) =>
  rows
    .map((r) => {
      const label = [r.year, r.make, r.model].filter(Boolean).join(" ");
      const price = Number(r.price);
      return `<li><a href="/listings/${a(r.id)}">${a(label)}</a>${Number.isFinite(price) ? ` – $${price.toLocaleString("en-US")}` : ""}</li>`;
    })
    .join("");

/** Links to the make pages of the makes on sale, most listed first. */
const makeLinks = (rows: Row[]) => {
  const count = new Map<string, number>();
  for (const r of rows) if (r.make) count.set(r.make, (count.get(r.make) ?? 0) + 1);
  return [...count.entries()]
    .sort((x, y) => y[1] - x[1] || x[0].localeCompare(y[0]))
    .map(([make]) => `<li><a href="/cars/${a(slugify(make))}">Used ${a(make)}</a></li>`)
    .join("");
};

const HOME_TITLE = "Car Market – Buy and sell used cars from private sellers";
const HOME_DESCRIPTION =
  "Browse used cars by make, model, price and distance. List your car for free, decode its VIN in one step, and see how your price compares to similar listings.";

export async function homePage({ request, env }: Ctx) {
  const origin = new URL(request.url).origin;
  const shell = await loadShell(env, request);
  const rows = (await latest(env, 200)) ?? [];
  const makes = makeLinks(rows);
  const recent = listingItems(rows.slice(0, 12));
  return renderShell(shell, {
    title: HOME_TITLE,
    description: HOME_DESCRIPTION,
    canonical: `${origin}/`,
    jsonLd: {
      "@context": "https://schema.org",
      "@type": "WebSite",
      name: "Car Market",
      url: `${origin}/`,
      potentialAction: {
        "@type": "SearchAction",
        target: `${origin}/listings?make={make}`,
        "query-input": "required name=make",
      },
    },
    bodyHtml: staticBody(
      `<h1>Find your next car. Straight from the owner.</h1>` +
        `<p>Browse private-seller listings by make, model, price and distance. Listing your own car is free: decode its VIN in one step and see how your price compares to similar cars.</p>` +
        `<p><a href="/listings">Browse all cars</a> · <a href="/price-check">Check a price</a> · <a href="/sell">Sell your car</a></p>` +
        (makes ? `<h2>Shop by make</h2><ul>${makes}</ul>` : "") +
        (recent ? `<h2>Just listed</h2><ul>${recent}</ul>` : ""),
    ),
  });
}

export async function listingsPage({ request, env }: Ctx) {
  const url = new URL(request.url);
  const shell = await loadShell(env, request);
  // Filtered, sorted and paged views are the app's (and noindex there); only the plain list is rendered here.
  if (url.search) return shell;
  const rows = await latest(env, 24);
  if (rows === null) return shell;
  return renderShell(shell, {
    title: "Used cars for sale | Car Market",
    description: "Used cars from private sellers. Filter by make, model, price, mileage, year and distance.",
    canonical: `${url.origin}/listings`,
    bodyHtml: staticBody(
      `<h1>Used cars for sale</h1>` +
        (rows.length ? `<ul>${listingItems(rows)}</ul>` : "<p>No listings right now.</p>") +
        (rows.length ? `<h2>By make</h2><ul>${makeLinks(rows)}</ul>` : ""),
    ),
  });
}

export async function priceCheckPage({ request, env }: Ctx) {
  const origin = new URL(request.url).origin;
  const shell = await loadShell(env, request);
  return renderShell(shell, {
    title: "Price check – is this car priced right? | Car Market",
    description:
      "Compare an asking price with similar used cars listed on Car Market. Enter the year, make, model, mileage and price.",
    canonical: `${origin}/price-check`,
    bodyHtml: staticBody(
      `<h1>Price check: is this car priced right?</h1>` +
        `<p>Enter a car's year, make, model, mileage and asking price, and Car Market compares it with similar used cars listed by private sellers, then tells you whether the price looks low, fair or high.</p>` +
        `<p><a href="/listings">Browse all cars</a></p>`,
    ),
  });
}
