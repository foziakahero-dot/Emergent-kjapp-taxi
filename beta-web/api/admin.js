import { gateway } from '../lib/gateway.js';
import { equal, html, keyFor, ready } from '../lib/shared.js';
import { limited, store } from '../lib/store.js';

function cell(value) {
  const text = String(value ?? '');
  const safe = /^[\s]*[=+@-]|^[\t\r\n]/.test(text) ? "'" + text : text;
  return '"' + safe.replaceAll('"', '""') + '"';
}

const confirmed = { confirmedAt: { $exists: true } };

async function admin(req, res) {
  if (req.method !== 'GET') return html(res, 405, 'Metoden støttes ikke', '');
  const secret = process.env.BETA_ADMIN_PASSWORD;
  if (!secret || !ready()) return html(res, 503, 'Administrasjonen er midlertidig stengt', '');
  try {
    const { registrations, limits } = await store();
    const auth = req.headers.authorization || '';
    const valid = equal(auth, 'Basic ' + Buffer.from('snar:' + secret).toString('base64'));
    if (!valid) {
      if (await limited(limits, keyFor(req, 'admin'), 10, 15 * 60000)) return html(res, 429, 'For mange forsøk', '');
      res.setHeader('WWW-Authenticate', 'Basic realm="SNAR Beta", charset="UTF-8"');
      return html(res, 401, 'Logg inn for å fortsette', '');
    }
    if (req.query.export === '1') {
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', 'attachment; filename="snar-beta-registreringer.csv"');
      res.write('\uFEFFregistreringsnummer;fornavn;mobilnummer;epost;område;bekreftet;markedsføring;samtykketekstversjon;founding_plass;utm_source;utm_medium;utm_campaign;utm_content;utm_term\r\n');
      const cursor = registrations.find(confirmed).sort({ confirmedAt: 1 });
      try {
        for await (const row of cursor) {
          const fields = ['SNAR-' + row._id.toUpperCase(), row.name, row.phone, row.email, row.area, row.confirmedAt.toISOString(),
            row.marketing ? 'Ja' : 'Nei', row.privacyVersion, row.foundingPosition, row.utm.source, row.utm.medium, row.utm.campaign, row.utm.content, row.utm.term];
          if (!res.write(fields.map(cell).join(';') + '\r\n')) await new Promise((resolve) => res.once('drain', resolve));
        }
      } finally {
        await cursor.close();
      }
      return res.end();
    }
    const [total, pending] = await Promise.all([
      registrations.countDocuments(confirmed),
      registrations.countDocuments({ confirmedAt: { $exists: false }, expiresAt: { $gt: new Date() } })
    ]);
    return html(res, 200, 'Betaregistreringer', '<p><strong>' + total + '</strong> bekreftede · ' + pending + ' venter på e-postbekreftelse</p><p><a class="button" href="/admin/registreringer.csv">Last ned CSV</a></p>');
  } catch {
    if (res.headersSent) return res.destroy();
    return html(res, 503, 'Administrasjonen er midlertidig stengt', '');
  }
}

export default gateway(admin);
