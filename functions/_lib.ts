// Shared helpers for the Cloudflare Pages Functions in this folder.
//
// The app is a client-rendered SPA, so crawlers (and link previews) that don't run
// JavaScript would see an empty page. These functions fetch the data for a few
// public routes at the edge and return the same index.html with real <title>,
// description, canonical, Open Graph, JSON-LD and a plain-HTML summary inside #root
// (React replaces it as soon as the app boots, so people see the normal UI).
//
// Runtime config (Cloudflare Pages → Settings → Variables): the same
// VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY used for the build are read here, or
// SUPABASE_URL / SUPABASE_ANON_KEY if you prefer separate names. If neither is set,
// every route falls back to the plain SPA shell.

import type { connect as workersConnect } from "cloudflare:sockets";
import { escapeHtml } from "../src/lib/listingSeo";
import { replyParser, type Conn, type Connect, type MailEnv } from "./_mail";

export interface Env extends MailEnv {
  ASSETS: { fetch(input: Request | string | URL): Promise<Response> };
  SUPABASE_URL?: string;
  SUPABASE_ANON_KEY?: string;
  VITE_SUPABASE_URL?: string;
  VITE_SUPABASE_ANON_KEY?: string;
  /** Who gets the "listing waiting for approval" emails (functions/_notify.ts). */
  NOTIFY_TO?: string;
}

export interface Ctx {
  request: Request;
  env: Env;
  params: Record<string, string | string[]>;
}

/**
 * Where operator emails go: NOTIFY_TO (Pages secret / server env). There is deliberately no built-in fallback
 * address (this repository is public): without it, null, and the caller sends nothing.
 */
export function notifyTo(env: Pick<Env, "NOTIFY_TO">, tag: string): string | null {
  const to = env.NOTIFY_TO?.trim();
  if (to) return to;
  console.warn(`[${tag}] NOTIFY_TO is not set: no email sent`);
  return null;
}

export function supabaseConfig(env: Env) {
  const url = (env.SUPABASE_URL ?? env.VITE_SUPABASE_URL ?? "").replace(/\/$/, "");
  const key = env.SUPABASE_ANON_KEY ?? env.VITE_SUPABASE_ANON_KEY ?? "";
  return url && key ? { url, key } : null;
}

/** Query the `carmarket` schema through PostgREST. Returns null on any failure. */
export async function rest<T>(
  env: Env,
  path: string,
  opts: { range?: [number, number] } = {},
): Promise<T | null> {
  const cfg = supabaseConfig(env);
  if (!cfg) return null;
  try {
    const headers: Record<string, string> = {
      apikey: cfg.key,
      Authorization: `Bearer ${cfg.key}`,
      "Accept-Profile": "carmarket",
    };
    if (opts.range) {
      headers.Range = `${opts.range[0]}-${opts.range[1]}`;
      headers["Range-Unit"] = "items";
    }
    const res = await fetch(`${cfg.url}/rest/v1/${path}`, { headers });
    if (!res.ok) return null;
    return (await res.json()) as T;
  } catch {
    return null;
  }
}

export function publicImageUrl(env: Env, bucket: string, path: string) {
  const cfg = supabaseConfig(env);
  if (!cfg) return null;
  const encoded = path.split("/").map(encodeURIComponent).join("/");
  return `${cfg.url}/storage/v1/object/public/${bucket}/${encoded}`;
}

export function loadShell(env: Env, request: Request) {
  return env.ASSETS.fetch(new URL("/", request.url));
}

export interface PageMeta {
  title: string;
  description: string;
  canonical: string;
  image?: string | null;
  jsonLd?: Record<string, unknown> | null;
  noindex?: boolean;
  /** Trusted, already-escaped HTML placed inside #root for non-JS crawlers. */
  bodyHtml?: string;
  ogType?: string;
}

const a = escapeHtml;

/** Rewrites <head> and #root of the built index.html. Plain string edits, so the same
 *  code runs on Cloudflare Pages Functions and on the Node server in server/. */
export async function renderShell(shell: Response, meta: PageMeta, status = 200) {
  const tags = [
    `<meta name="description" content="${a(meta.description)}">`,
    `<link rel="canonical" href="${a(meta.canonical)}">`,
    meta.noindex ? `<meta name="robots" content="noindex">` : "",
    `<meta property="og:site_name" content="Car Market">`,
    `<meta property="og:type" content="${a(meta.ogType ?? "website")}">`,
    `<meta property="og:title" content="${a(meta.title)}">`,
    `<meta property="og:description" content="${a(meta.description)}">`,
    `<meta property="og:url" content="${a(meta.canonical)}">`,
    meta.image ? `<meta property="og:image" content="${a(meta.image)}">` : "",
    `<meta name="twitter:card" content="${meta.image ? "summary_large_image" : "summary"}">`,
    // "<" is escaped so listing text can never close the script element.
    meta.jsonLd
      ? `<script type="application/ld+json">${JSON.stringify(meta.jsonLd).replace(/</g, "\\u003c")}</script>`
      : "",
  ]
    .filter(Boolean)
    .join("\n");

  let html = await shell.text();
  html = html
    .replace(/<title>[\s\S]*?<\/title>/i, () => `<title>${a(meta.title)}</title>`)
    .replace(/<meta\s+name="description"[^>]*>/gi, "")
    .replace(/<meta\s+property="og:[^"]*"[^>]*>/gi, "")
    .replace(/<meta\s+name="twitter:card"[^>]*>/gi, "")
    .replace(/<\/head>/i, () => `${tags}\n</head>`);
  if (meta.bodyHtml) {
    html = html.replace(/<div id="root">\s*<\/div>/i, () => `<div id="root">${meta.bodyHtml}</div>`);
  }

  return new Response(html, {
    status,
    headers: {
      ...SECURITY_HEADERS,
      "content-type": "text/html; charset=utf-8",
      "cache-control": "public, max-age=60, s-maxage=300",
    },
  });
}

/** No other site can show a page in a frame, and a page can't load plugins or move its base address. public/_headers
 *  holds the same list for what Pages serves without a Function. */
const SECURITY_HEADERS = {
  "content-security-policy": "frame-ancestors 'none'; base-uri 'self'; object-src 'none'",
  "x-frame-options": "DENY",
  "x-content-type-options": "nosniff",
  "referrer-policy": "strict-origin-when-cross-origin",
  "permissions-policy": "camera=(), microphone=(), geolocation=()",
};

export const staticBody = (inner: string) =>
  `<main style="max-width:48rem;margin:0 auto;padding:1.5rem 1rem;font-family:system-ui,sans-serif;line-height:1.5">${inner}</main>`;

/**
 * SMTP over a Workers TCP socket (node:tls isn't available on Pages). `connect` is passed in from
 * "cloudflare:sockets" by the Pages Function, so this file stays importable by the Node server in server/.
 */
export function workersSmtpConnect(connect: typeof workersConnect): Connect {
  return async (host: string, port: number): Promise<Conn> => {
    const socket = connect({ hostname: host, port }, { secureTransport: "on" });
    const writer = socket.writable.getWriter();
    const reader = socket.readable.getReader();
    const enc = new TextEncoder();
    const dec = new TextDecoder();
    const parse = replyParser();
    return {
      write: (s) => writer.write(enc.encode(s)),
      async reply() {
        for (;;) {
          const { value, done } = await reader.read();
          if (done) throw new Error("SMTP connection closed unexpectedly");
          const r = parse(dec.decode(value, { stream: true }));
          if (r) return r;
        }
      },
      close: () => socket.close().catch(() => {}),
    };
  };
}
