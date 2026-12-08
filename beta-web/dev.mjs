import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';

const routes = {
  '/api/campaign': (await import('./api/campaign.js')).default,
  '/api/register': (await import('./api/register.js')).default,
  '/api/confirm': (await import('./api/confirm.js')).default,
  '/api/admin': (await import('./api/admin.js')).default,
  '/api/retry': (await import('./api/retry.js')).default
};

const backendOnly = process.env.BETA_GATEWAY_MODE === '1';
const { equal } = await import('./lib/shared.js');

const mime = {
  html: 'text/html; charset=utf-8', css: 'text/css; charset=utf-8',
  js: 'text/javascript; charset=utf-8', webp: 'image/webp', svg: 'image/svg+xml', woff2: 'font/woff2'
};

createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  const pathname = url.pathname;
  const route = pathname.startsWith('/admin') ? routes['/api/admin'] : routes[pathname];
  res.status = (status) => { res.statusCode = status; return res; };
  res.send = (value) => res.end(value);
  res.json = (value) => {
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.end(JSON.stringify(value));
  };
  if (backendOnly && (!route || !process.env.BETA_GATEWAY_SECRET ||
      !equal(req.headers['x-snar-gateway'], process.env.BETA_GATEWAY_SECRET))) {
    if (pathname === '/healthz' && req.method === 'GET') return res.status(200).end('ok');
    return res.status(404).end();
  }
  if (route) {
    req.query = Object.fromEntries(url.searchParams);
    if (pathname === '/admin/registreringer.csv') req.query.export = '1';
    try {
      let raw = '';
      for await (const part of req) {
        raw += part;
        if (Buffer.byteLength(raw) > 4096) return res.status(413).end();
      }
      req.body = req.headers['content-type']?.startsWith('application/x-www-form-urlencoded')
        ? Object.fromEntries(new URLSearchParams(raw)) : raw;
      return await route(req, res);
    } catch {
      if (!res.headersSent) return res.status(500).end();
      return res.destroy();
    }
  }
  const file = pathname === '/' ? '/index.html' : pathname;
  if (!/^\/(?:assets\/)?[\w.-]+\.(html|css|js|webp|svg|woff2)$/.test(file)) return res.status(404).end();
  try {
    const data = await readFile(new URL('./public' + file, import.meta.url));
    res.setHeader('Content-Type', mime[file.split('.').at(-1)]);
    res.end(data);
  } catch (error) {
    res.status(error.code === 'ENOENT' ? 404 : 500).end();
  }
}).listen(Number(process.env.PORT || 4173), backendOnly ? '0.0.0.0' : '127.0.0.1', async () => {
  if (!backendOnly || !process.env.BETA_MONGODB_URI) return;
  try {
    const { store } = await import('./lib/store.js');
    await store();
    console.info('SNAR beta database connection and indexes are ready');
  } catch {
    console.error('SNAR beta database connection or index setup failed');
  }
});
