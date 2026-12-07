// Static files from dist/ under /minigrid/, traversal-safe.
import { readFile, stat } from 'node:fs/promises';
import { extname, normalize, resolve, sep } from 'node:path';
import type { ServerResponse } from 'node:http';

export const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.txt': 'text/plain; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
};

/**
 * Maps a URL path under /minigrid/ to a file inside root, or null if it escapes root or is malformed.
 * `/minigrid/` maps to index.html.
 */
export function resolveStatic(root: string, urlPath: string): string | null {
  if (!urlPath.startsWith('/minigrid/')) return null;
  let rel: string;
  try {
    rel = decodeURIComponent(urlPath.slice('/minigrid/'.length));
  } catch {
    return null;
  }
  if (rel.includes('\0')) return null;
  if (rel === '' || rel.endsWith('/')) rel += 'index.html';
  const base = resolve(root);
  const full = resolve(base, normalize(rel).replace(/^[\\/]+/, ''));
  if (full !== base && !full.startsWith(base + sep)) return null;
  return full;
}

export async function serveStatic(root: string, urlPath: string, res: ServerResponse): Promise<void> {
  const file = resolveStatic(root, urlPath);
  const notFound = () => void res.writeHead(404, { 'content-type': 'text/plain' }).end('Not found');
  if (!file) return notFound();
  try {
    const st = await stat(file);
    if (!st.isFile()) return notFound();
    const body = await readFile(file);
    const ext = extname(file).toLowerCase();
    const cache = urlPath.startsWith('/minigrid/assets/') ? 'public, max-age=31536000, immutable' : ext === '.html' ? 'no-cache' : 'public, max-age=3600';
    res.writeHead(200, { 'content-type': MIME[ext] ?? 'application/octet-stream', 'cache-control': cache, 'x-content-type-options': 'nosniff' }).end(body);
  } catch {
    notFound();
  }
}
