import nodemailer from 'nodemailer';
import { contact, origin, providerReady, sign } from './shared.js';


const betaSender = 'SNAR <post@snarapp.no>';
// The beta site's public/assets/logo.svg, exported as PNG for email clients.
const logo = [
  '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',
].join('');
const escapeHtml = (value) => value.replaceAll('&', '&amp;').replaceAll('<', '&lt;')
  .replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&#39;');

function emailHtml(subject, text, confirmationUrl) {
  const body = text.split('\n\n').map((paragraph) => {
    const lines = paragraph.split('\n').map((line) => {
      if (confirmationUrl && line === confirmationUrl) {
        const href = escapeHtml(confirmationUrl);
        return '<a href="' + href + '" style="display:inline-block;margin:12px 0;padding:12px 18px;background:#c41320;color:#fff;border-radius:8px;text-decoration:none;font-weight:700">Bekreft e-postadressen</a><br><a href="' + href + '" style="color:#9f1520;font-size:13px;overflow-wrap:anywhere">Åpne bekreftelseslenken</a>';
      }
      return escapeHtml(line);
    });
    return '<p style="margin:0 0 16px">' + lines.join('<br>') + '</p>';
  }).join('');
  return '<!doctype html><html lang="nb"><body style="margin:0;padding:24px;background:#f3f5f8;font-family:Arial,sans-serif;color:#132035">'
    + '<table role="presentation" style="margin:auto;max-width:560px;width:100%;background:#fff;border-radius:12px"><tr><td style="padding:26px">'
    + '<img src="cid:snar-logo" alt="SNAR" width="40" height="40" style="display:block;border:0">'
    + '<h1 style="font-size:23px;line-height:1.28;margin:16px 0">' + escapeHtml(subject) + '</h1>'
    + '<div style="font-size:15px;line-height:1.55">' + body + '</div>'
    + '<p style="border-top:1px solid #e1e5eb;padding-top:14px;margin:20px 0 0;font-size:13px;color:#425269">SNAR · <a href="mailto:post@snarapp.no" style="color:#425269">post@snarapp.no</a></p>'
    + '</td></tr></table></body></html>';
}

let smtp;
export async function send(to, subject, text, id, confirmationUrl) {
  if (process.env.BETA_RESEND_API_KEY) {
    const result = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + process.env.BETA_RESEND_API_KEY, 'Content-Type': 'application/json', 'Idempotency-Key': id },
      body: JSON.stringify({
        from: betaSender, to: [to], reply_to: 'post@snarapp.no', subject, text,
        html: emailHtml(subject, text, confirmationUrl),
        attachments: [{ filename: 'snar-logo.png', content: logo, content_id: 'snar-logo' }]
      }),
      signal: AbortSignal.timeout(7000)
    });
    if (!result.ok) throw new Error('Mail provider response ' + result.status);
    return;
  }
  if (process.env.BETA_MAIL_RELAY_URL) {
    const response = await relay({ to, subject, text, id });
    if (!response.ok) throw new Error('Mail relay response ' + response.status);
    return;
  }
  const port = Number(process.env.BETA_SMTP_PORT || 465);
  if (port !== 465 && port !== 587) throw new Error('Unsupported SMTP submission port');
  smtp ??= nodemailer.createTransport({
    host: process.env.BETA_SMTP_HOST, port, secure: port === 465, requireTLS: port === 587,
    auth: { user: process.env.BETA_SMTP_USER, pass: process.env.BETA_SMTP_PASSWORD },
    connectionTimeout: 7000, greetingTimeout: 7000, socketTimeout: 7000
  });
  const result = await smtp.sendMail({
    from: process.env.BETA_MAIL_FROM, replyTo: contact, to, subject, text,
    messageId: '<' + id + '@beta.snarapp.no>'
  });
  if (!result.accepted.length) throw new Error('Mail recipient was not accepted');
}

async function relay(data, timeout = 16000) {
  return fetch(process.env.BETA_MAIL_RELAY_URL, {
    method: 'POST', redirect: 'error',
    headers: { 'x-snar-gateway': process.env.BETA_GATEWAY_SECRET, 'Content-Type': 'application/json' },
    body: JSON.stringify(data), signal: AbortSignal.timeout(timeout)
  });
}

export async function mailReady() {
  if (process.env.BETA_RESEND_API_KEY) return true;
  if (!process.env.BETA_MAIL_RELAY_URL) return providerReady();
  try {
    return (await relay({ probe: true }, 3500)).ok;
  } catch {
    return false;
  }
}

export const verificationToken = (id) => id + '.' + sign('confirm:' + id);

export async function deliver(registrations, entry, kind) {
  const now = new Date();
  const path = 'mail.' + kind;
  const lease = new Date(now.getTime() + 120000);
  const claimed = await registrations.updateOne(
    { _id: entry._id, expiresAt: { $gt: now }, [path + '.sentAt']: { $exists: false }, [path + '.nextAt']: { $lte: now }, [path + '.attempts']: { $lt: 5 } },
    { $set: { [path + '.nextAt']: lease }, $inc: { [path + '.attempts']: 1 } }
  );
  if (!claimed.modifiedCount) return;
  let message;
  let confirmationUrl;
  const number = 'SNAR-' + entry._id.toUpperCase();
  if (kind === 'verify') {
    confirmationUrl = new URL('/api/confirm', origin());
    confirmationUrl.searchParams.set('t', verificationToken(entry._id));
    confirmationUrl = confirmationUrl.href;
    message = [entry.email, 'Bekreft påmeldingen din til SNAR', 'Hei ' + entry.name + '!\n\nBekreft at du vil stå på ventelisten til SNARs Oslo-beta:\n' + confirmationUrl + '\n\nLenken er gyldig i 24 timer.'];
  } else if (kind === 'welcome') {
    const benefit = entry.foundingPosition ? '\n\nDu har sikret deg en av de første 500 plassene. Du får 50 % rabatt på første tur i Oslo-betaen.' : '';
    message = [entry.email, 'Du står på ventelisten til SNAR', 'Hei ' + entry.name + '!\n\nDu står nå på ventelisten til SNARs Oslo-beta.\nRegistreringsnummer: ' + number + benefit + '\n\nVi kontakter deg når vi kan tilby deg tilgang.'];
  } else {
    message = [process.env.BETA_ADMIN_EMAIL || contact, 'Ny bekreftet SNAR-betaregistrering', 'En ny påmelding er bekreftet.\nRegistreringsnummer: ' + number + '\nOmråde: ' + entry.area + '\n\nOversikt: ' + origin() + '/admin'];
  }
  try {
    await send(...message, 'snar-beta-' + kind + '-' + entry._id, confirmationUrl);
  } catch (error) {
    console.warn('Beta mail delivery failed', kind, error.code || 'provider');
    await registrations.updateOne({ _id: entry._id, [path + '.nextAt']: lease },
      { $set: { [path + '.nextAt']: new Date(Date.now() + 30 * 60000) } });
    return;
  }
  const sentAt = new Date();
  await registrations.updateOne({ _id: entry._id, [path + '.nextAt']: lease },
    { $set: { [path + '.sentAt']: sentAt } });
  if (kind === 'verify') {
    await registrations.updateOne({ _id: entry._id, confirmedAt: { $exists: false }, [path + '.sentAt']: sentAt },
      { $set: { expiresAt: new Date(sentAt.getTime() + 24 * 60 * 60000) } });
  }
}
