import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import type { IncomingMessage, ServerResponse } from "node:http";
import { extname, join, resolve, sep } from "node:path";

export const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".webmanifest": "application/manifest+json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".ttf": "font/ttf",
  ".txt": "text/plain; charset=utf-8",
  ".map": "application/json; charset=utf-8",
  ".wasm": "application/wasm",
};

/** Always revalidated: they point at the current hashed files, or are the service worker itself. */
const NO_CACHE = new Set(["/version.json", "/index.html", "/sw.js", "/registerSW.js", "/manifest.webmanifest"]);

export function cacheControl(urlPath: string): string {
  if (NO_CACHE.has(urlPath) || urlPath === "/") return "no-cache";
  // Vite names everything under /assets with a content hash.
  if (urlPath.startsWith("/assets/") || /^\/workbox-[\w-]+\.js$/.test(urlPath)) return "public, max-age=31536000, immutable";
  return "public, max-age=86400";
}

async function fileAt(root: string, urlPath: string): Promise<{ path: string; size: number; mtime: Date } | null> {
  let decoded: string;
  try { decoded = decodeURIComponent(urlPath); } catch { return null; }
  if (decoded.includes("\0")) return null;
  const path = resolve(join(root, decoded));
  if (path !== root && !path.startsWith(root + sep)) return null;
  try {
    let s = await stat(path);
    let p = path;
    if (s.isDirectory()) {
      p = join(path, "index.html");
      s = await stat(p);
    }
    return s.isFile() ? { path: p, size: s.size, mtime: s.mtime } : null;
  } catch {
    return null;
  }
}

/**
 * Serves `root` (the app's dist). A missing path with no file extension falls
 * back to index.html so hash routes and deep links load the app; a missing
 * file with an extension is a 404.
 */
export async function serveStatic(root: string, req: IncomingMessage, res: ServerResponse, urlPath: string): Promise<void> {
  const method = req.method ?? "GET";
  if (method !== "GET" && method !== "HEAD") {
    res.writeHead(405, { Allow: "GET, HEAD" }).end();
    return;
  }
  let file = await fileAt(root, urlPath);
  let servedPath = urlPath;
  if (!file && !extname(urlPath)) {
    file = await fileAt(root, "/index.html");
    servedPath = "/index.html";
  }
  if (!file) {
    res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" }).end("not found\n");
    return;
  }
  if (file.path.endsWith(`${sep}index.html`) && !servedPath.startsWith("/assets/")) servedPath = "/index.html";
  res.writeHead(200, {
    "Content-Type": MIME[extname(file.path).toLowerCase()] ?? "application/octet-stream",
    "Content-Length": String(file.size),
    "Cache-Control": cacheControl(servedPath),
    "Last-Modified": file.mtime.toUTCString(),
    "X-Content-Type-Options": "nosniff",
    ...(servedPath === "/index.html" ? { "Referrer-Policy": "no-referrer" } : {}),
  });
  if (method === "HEAD") return void res.end();
  createReadStream(file.path).on("error", () => res.destroy()).pipe(res);
}
