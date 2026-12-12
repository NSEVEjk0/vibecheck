import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { analyze, radar, AnalyzeError } from './lib/analyze.mjs';

try {
  process.loadEnvFile?.();
} catch {
  /* no .env file; use the ambient environment */
}

const PORT = Number(process.env.PORT || 4173);
const ROOT = process.cwd();
const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url || '/', `http://localhost:${PORT}`);
    if (url.pathname === '/api/analyze') {
      const input = url.searchParams.get('mint') || url.searchParams.get('query') || '';
      try {
        const result = await analyze(input);
        res.writeHead(200, {
          'content-type': 'application/json; charset=utf-8',
          'cache-control': 'no-store',
        });
        res.end(JSON.stringify(result));
      } catch (error) {
        const status = error instanceof AnalyzeError ? error.status : 500;
        const code = error instanceof AnalyzeError ? error.code : 'INTERNAL_ERROR';
        const message =
          error instanceof AnalyzeError ? error.message : 'Unable to analyze this token right now.';
        res.writeHead(status, { 'content-type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: false, error: { code, message } }));
      }
      return;
    }

    if (url.pathname === '/api/radar') {
      try {
        const result = await radar();
        res.writeHead(200, {
          'content-type': 'application/json; charset=utf-8',
          'cache-control': 'public, max-age=30',
        });
        res.end(JSON.stringify(result));
      } catch {
        res.writeHead(502, { 'content-type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: false, error: { code: 'RADAR_UNAVAILABLE', message: 'The live pool feed is busy. Try again in a moment.' } }));
      }
      return;
    }

    let filePath = normalize(decodeURIComponent(url.pathname)).replace(/^(\.\.[/\\])+/, '');
    if (filePath === '/' || filePath === '') filePath = '/index.html';
    if (filePath === '/radar') filePath = '/radar.html';
    filePath = join(ROOT, filePath);
    if (!filePath.startsWith(ROOT)) {
      res.writeHead(403);
      res.end('Forbidden');
      return;
    }
    const body = await readFile(filePath);
    res.writeHead(200, {
      'content-type': TYPES[extname(filePath)] || 'application/octet-stream',
      'cache-control': extname(filePath) === '.html' ? 'no-cache' : 'public, max-age=60',
    });
    res.end(body);
  } catch {
    res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
    res.end('Not found');
  }
});

server.listen(PORT, () => console.log(`VibeCheck local server on http://localhost:${PORT}`));
