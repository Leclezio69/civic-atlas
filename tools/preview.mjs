import { createServer } from 'node:http';
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { resolve, sep, extname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { pipeline } from 'node:stream/promises';
import { Readable } from 'node:stream';
import { loginResponse, readLoginFields, sessionResponse } from '../lib/studio-auth.mjs';

const root = fileURLToPath(new URL('../dist', import.meta.url));
const types = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.svg': 'image/svg+xml',
  '.wasm': 'application/wasm',
  '.webp': 'image/webp',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.mp3': 'audio/mpeg',
  '.m4a': 'audio/mp4',
  '.pdf': 'application/pdf'
};

function toRequest(request) {
  const host = request.headers.host || '127.0.0.1';
  const url = 'http://' + host + request.url;
  const headers = new Headers();
  for (const [key, value] of Object.entries(request.headers)) {
    if (value == null) continue;
    headers.set(key, Array.isArray(value) ? value.join(', ') : value);
  }
  const init = { method: request.method, headers };
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    init.body = Readable.toWeb(request);
    init.duplex = 'half';
  }
  return new Request(url, init);
}

async function writeFetchResponse(response, fetchResponse) {
  const headers = {};
  fetchResponse.headers.forEach((value, key) => {
    if (key.toLowerCase() === 'set-cookie') return;
    headers[key] = value;
  });
  const cookies = typeof fetchResponse.headers.getSetCookie === 'function'
    ? fetchResponse.headers.getSetCookie()
    : [];
  if (cookies.length) headers['Set-Cookie'] = cookies;
  response.writeHead(fetchResponse.status, headers);
  if (!fetchResponse.body) {
    response.end();
    return;
  }
  await pipeline(Readable.fromWeb(fetchResponse.body), response);
}

const server = createServer(async (request, response) => {
  let pathname;
  try {
    pathname = decodeURIComponent(new URL(request.url, 'http://localhost').pathname);
  } catch {
    response.writeHead(400).end();
    return;
  }

  if (pathname === '/__studio-login' || pathname === '/api/studio-login') {
    if (request.method !== 'POST') {
      response.writeHead(405, { Allow: 'POST' }).end();
      return;
    }
    const fetchRequest = toRequest(request);
    const fields = await readLoginFields(fetchRequest);
    await writeFetchResponse(response, loginResponse(fetchRequest, fields));
    return;
  }

  if (pathname === '/__studio-session' || pathname === '/api/studio-session') {
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      response.writeHead(405, { Allow: 'GET, HEAD' }).end();
      return;
    }
    const fetchResponse = sessionResponse(toRequest(request));
    if (request.method === 'HEAD') {
      response.writeHead(fetchResponse.status, {
        'Content-Type': 'application/json',
        'Cache-Control': 'no-store'
      }).end();
      return;
    }
    await writeFetchResponse(response, fetchResponse);
    return;
  }

  if (!['GET', 'HEAD'].includes(request.method)) {
    response.writeHead(405, { Allow: 'GET, HEAD' }).end();
    return;
  }
  const file = resolve(root, '.' + (pathname === '/' ? '/index.html' : pathname));
  if (!file.startsWith(root + sep)) {
    response.writeHead(404).end();
    return;
  }
  try {
    const info = await stat(file);
    if (!info.isFile()) {
      response.writeHead(404).end();
      return;
    }
    response.writeHead(200, {
      'Content-Type': types[extname(file)] || 'application/octet-stream',
      'Content-Length': info.size
    });
    if (request.method === 'HEAD') response.end();
    else await pipeline(createReadStream(file), response);
  } catch {
    if (!response.headersSent) response.writeHead(404).end();
    else response.destroy();
  }
});

const port = Number(process.env.PORT || 4173);
server.on('error', error => {
  console.error(error.message);
  process.exitCode = 1;
});
server.listen(port, '127.0.0.1', () => {
  console.log('Civic Atlas is running at http://127.0.0.1:' + server.address().port);
});
