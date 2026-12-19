// Tiny static file server with HTTP Range support, mirroring the data server's static-file behaviour
// (no gzip on .bin/.zst, Accept-Ranges, immutable cache on versioned data, no-cache manifest).
import { createServer } from 'node:http';
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { extname, join, normalize, sep } from 'node:path';

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.bin': 'application/octet-stream',
  '.zst': 'application/octet-stream',
};

/**
 * @param {{ mounts: Record<string, string>, ranges?: boolean, log?: boolean }} opts
 *   mounts: URL prefix -> directory, e.g. { '/poetry/': 'dist/poetry', '/': 'preview/public' }
 */
export function createStaticServer({ mounts, ranges = true, log = false }) {
  const prefixes = Object.keys(mounts).sort((a, b) => b.length - a.length);
  return createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost');
    let pathname = decodeURIComponent(url.pathname);
    const prefix = prefixes.find((p) => pathname.startsWith(p));
    if (!prefix) return send(res, 404, 'not found');
    const base = mounts[prefix];
    let rel = pathname.slice(prefix.length) || 'index.html';
    if (rel.endsWith('/')) rel += 'index.html';
    const file = normalize(join(base, rel));
    if (!file.startsWith(normalize(base) + sep) && file !== normalize(base)) return send(res, 403, 'forbidden');
    let info;
    try {
      info = await stat(file);
      if (info.isDirectory()) return send(res, 404, 'not found');
    } catch {
      return send(res, 404, 'not found');
    }
    const headers = {
      'Content-Type': TYPES[extname(file)] || 'application/octet-stream',
      'Access-Control-Allow-Origin': '*',
    };
    if (ranges) headers['Accept-Ranges'] = 'bytes';
    if (/\/v\d+\/(packs|poets|embedded)\//.test(pathname)) headers['Cache-Control'] = 'public, max-age=31536000, immutable';
    else headers['Cache-Control'] = 'no-cache';

    const range = ranges && req.headers.range && /^bytes=(\d*)-(\d*)$/.exec(req.headers.range);
    if (range) {
      let start = range[1] === '' ? info.size - Number(range[2]) : Number(range[1]);
      let end = range[1] === '' || range[2] === '' ? info.size - 1 : Number(range[2]);
      end = Math.min(end, info.size - 1);
      if (start > end || start >= info.size) {
        res.writeHead(416, { 'Content-Range': `bytes */${info.size}` });
        return res.end();
      }
      res.writeHead(206, { ...headers, 'Content-Length': end - start + 1, 'Content-Range': `bytes ${start}-${end}/${info.size}` });
      if (log) console.log(`206 ${pathname} ${start}-${end}`);
      if (req.method === 'HEAD') return res.end();
      return createReadStream(file, { start, end }).pipe(res);
    }
    res.writeHead(200, { ...headers, 'Content-Length': info.size });
    if (log) console.log(`200 ${pathname}`);
    if (req.method === 'HEAD') return res.end();
    createReadStream(file).pipe(res);
  });
}

function send(res, code, text) {
  res.writeHead(code, { 'Content-Type': 'text/plain; charset=utf-8' });
  res.end(text);
}
