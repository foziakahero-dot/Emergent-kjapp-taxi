export function gateway(handler) {
  return async (req, res) => {
    const base = process.env.BETA_GATEWAY_ORIGIN;
    if (!base || process.env.BETA_GATEWAY_MODE === '1') return handler(req, res);
    if (!process.env.BETA_GATEWAY_SECRET) return res.status(503).end();
    const url = new URL(req.url, base);
    if (url.origin !== base) return res.status(400).end();
    const headers = { 'x-snar-gateway': process.env.BETA_GATEWAY_SECRET };
    for (const name of ['origin', 'content-type', 'authorization', 'x-vercel-forwarded-for']) {
      if (req.headers[name]) headers[name] = req.headers[name];
    }
    let payload;
    if (req.method === 'POST') {
      payload = typeof req.body === 'string' ? req.body :
        headers['content-type']?.startsWith('application/x-www-form-urlencoded') ?
          new URLSearchParams(req.body).toString() : JSON.stringify(req.body);
      if (!payload || Buffer.byteLength(payload) > 4096) return res.status(413).end();
    }
    try {
      const upstream = await fetch(url, {
        method: req.method, headers, body: payload, redirect: 'error',
        signal: AbortSignal.timeout(25000)
      });
      res.status(upstream.status);
      for (const name of ['cache-control', 'content-type', 'content-disposition', 'www-authenticate', 'x-robots-tag']) {
        const value = upstream.headers.get(name);
        if (value) res.setHeader(name, value);
      }
      for await (const chunk of upstream.body || []) {
        if (!res.write(chunk)) await new Promise((resolve) => res.once('drain', resolve));
      }
      return res.end();
    } catch {
      if (res.headersSent) return res.destroy();
      res.setHeader('Cache-Control', 'no-store');
      return res.status(503).json({ error: 'Tjenesten er midlertidig utilgjengelig.' });
    }
  };
}
