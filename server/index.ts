// Self-hosted server for Car Market: serves the built SPA from dist/ and runs the same
// SEO handlers as the Cloudflare Pages Functions in functions/ (listing and make/model
// pages, sitemap.xml, robots.txt), plus POST /api/listings/notify, which emails the admin
// about listings waiting for approval. Plain Node, no runtime dependencies.
//
//   npm run build:all && npm start
//
// Environment:
//   VITE_SUPABASE_URL, VITE_SUPABASE_ANON_KEY   read at runtime for the SEO routes
//   SITE_URL   public origin, e.g. https://car-market.example.com (used for canonical
//              URLs and the sitemap; recommended behind a reverse proxy)
//   PORT (8787), HOST (127.0.0.1), DIST_DIR (./dist)
//   SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS, NOTIFY_TO, NOTIFY_FROM   approval emails
//              (see functions/_mail.ts; without them the notice is only logged)

import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { readFile, stat } from "node:fs/promises";
import path from "node:path";
import { onRequestGet as listingPage } from "../functions/listings/[id]";
import { onRequestGet as carsPage } from "../functions/cars/[[path]]";
import { onRequestGet as sitemap } from "../functions/sitemap.xml";
import { onRequestGet as robots } from "../functions/robots.txt";
import { homePage, listingsPage, priceCheckPage } from "../functions/_browse";
import type { Ctx, Env } from "../functions/_lib";
import { sendContact } from "../functions/_contact";
import { notifyListingReview } from "../functions/_notify";
import { connectNode } from "./smtp";

const PORT = Number(process.env.PORT ?? 8787);
const HOST = process.env.HOST ?? "127.0.0.1";
const DIST = path.resolve(process.env.DIST_DIR ?? "dist");
const SITE_URL = process.env.SITE_URL?.replace(/\/$/, "");

const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
  ".txt": "text/plain; charset=utf-8",
  ".xml": "application/xml; charset=utf-8",
  ".map": "application/json",
};

async function readStatic(urlPath: string): Promise<Response | null> {
  let rel: string;
  try {
    rel = decodeURIComponent(urlPath);
  } catch {
    return null;
  }
  if (rel.includes("\0")) return null;
  const file = path.join(DIST, path.normalize(rel));
  if (file !== DIST && !file.startsWith(DIST + path.sep)) return null; // no path traversal

  try {
    const target = (await stat(file)).isDirectory() ? path.join(file, "index.html") : file;
    const body = await readFile(target);
    const ext = path.extname(target).toLowerCase();
    const cache = target.includes(`${path.sep}assets${path.sep}`)
      ? "public, max-age=31536000, immutable" // Vite fingerprints everything under assets/
      : ext === ".html"
        ? "no-cache"
        : "public, max-age=3600";
    return new Response(body, {
      headers: { "content-type": MIME[ext] ?? "application/octet-stream", "cache-control": cache },
    });
  } catch {
    return null;
  }
}

const env: Env = {
  ASSETS: {
    async fetch(input) {
      const url = input instanceof Request ? new URL(input.url) : new URL(String(input));
      return (await readStatic(url.pathname)) ?? new Response("Not found", { status: 404 });
    },
  },
  VITE_SUPABASE_URL: process.env.VITE_SUPABASE_URL,
  VITE_SUPABASE_ANON_KEY: process.env.VITE_SUPABASE_ANON_KEY,
  SUPABASE_URL: process.env.SUPABASE_URL,
  SUPABASE_ANON_KEY: process.env.SUPABASE_ANON_KEY,
  SMTP_HOST: process.env.SMTP_HOST,
  SMTP_PORT: process.env.SMTP_PORT,
  SMTP_USER: process.env.SMTP_USER,
  SMTP_PASS: process.env.SMTP_PASS,
  NOTIFY_TO: process.env.NOTIFY_TO,
  NOTIFY_FROM: process.env.NOTIFY_FROM,
};

const MAX_BODY = 16 * 1024;

async function readBody(req: IncomingMessage) {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    if (size > MAX_BODY) throw new Error("Body too large");
    chunks.push(chunk as Buffer);
  }
  return Buffer.concat(chunks);
}

function originOf(req: IncomingMessage) {
  if (SITE_URL) return SITE_URL;
  const proto = String(req.headers["x-forwarded-proto"] ?? "http").split(",")[0];
  const host = String(req.headers["x-forwarded-host"] ?? req.headers.host ?? `localhost:${PORT}`).split(",")[0];
  return `${proto}://${host}`;
}

async function route(req: IncomingMessage): Promise<Response> {
  const method = req.method ?? "GET";
  const url = new URL(req.url ?? "/", originOf(req));

  if (url.pathname === "/api/listings/notify") {
    if (method !== "POST") return new Response("Method not allowed", { status: 405, headers: { allow: "POST" } });
    const body = await readBody(req).catch(() => null);
    if (!body) return new Response("Payload too large", { status: 413 });
    const headers = new Headers();
    if (req.headers.authorization) headers.set("authorization", req.headers.authorization);
    return notifyListingReview(new Request(url, { method, headers, body }), env, connectNode);
  }

  if (url.pathname === "/api/contact") {
    if (method !== "POST") return new Response("Method not allowed", { status: 405, headers: { allow: "POST" } });
    const body = await readBody(req).catch(() => null);
    if (!body) return new Response("Payload too large", { status: 413 });
    return sendContact(new Request(url, { method, body }), env, connectNode);
  }

  if (method !== "GET" && method !== "HEAD") {
    return new Response("Method not allowed", { status: 405, headers: { allow: "GET, HEAD" } });
  }

  const request = new Request(url, { method: "GET" });
  const ctx = (params: Ctx["params"] = {}): Ctx => ({ request, env, params });
  const p = url.pathname;

  if (p === "/healthz") return new Response("ok");
  if (p === "/robots.txt") return robots(ctx());
  if (p === "/sitemap.xml") return sitemap(ctx());

  if (p === "/") return homePage(ctx());
  if (p === "/listings" || p === "/listings/") return listingsPage(ctx());
  if (p === "/price-check") return priceCheckPage(ctx());

  const listing = /^\/listings\/([^/]+)\/?$/.exec(p);
  if (listing) return listingPage(ctx({ id: listing[1] }));

  const cars = /^\/cars\/(.+?)\/?$/.exec(p);
  if (cars) return carsPage(ctx({ path: cars[1].split("/") }));

  const asset = await readStatic(p);
  if (asset) return asset;
  // A missing file with an extension is a real 404; anything else is a client-side route.
  if (/\.[a-z0-9]+$/i.test(p)) return new Response("Not found", { status: 404 });
  return (await readStatic("/index.html")) ?? new Response("Build missing: run npm run build", { status: 500 });
}

async function handle(req: IncomingMessage, res: ServerResponse) {
  try {
    const response = await route(req);
    const headers: Record<string, string> = { "x-content-type-options": "nosniff" };
    response.headers.forEach((value, key) => (headers[key] = value));
    res.writeHead(response.status, headers);
    if (req.method === "HEAD") res.end();
    else res.end(Buffer.from(await response.arrayBuffer()));
  } catch (err) {
    console.error(`${req.method} ${req.url}`, err);
    res.writeHead(500, { "content-type": "text/plain; charset=utf-8" });
    res.end("Internal server error");
  }
}

createServer((req, res) => void handle(req, res)).listen(PORT, HOST, () => {
  console.log(`Car Market listening on http://${HOST}:${PORT} (dist: ${DIST}${SITE_URL ? `, site: ${SITE_URL}` : ""})`);
});
