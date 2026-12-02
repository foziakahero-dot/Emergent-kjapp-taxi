import nodemailer from 'nodemailer';
import { contact, origin, providerReady, sign } from './shared.js';

let smtp;
export async function send(to, subject, text, id) {
  if (process.env.BETA_MAIL_RELAY_URL) {
    const response = await relay({ to, subject, text, id });
    if (!response.ok) throw new Error('Mail relay response ' + response.status);
    return;
  }
  if (process.env.BETA_RESEND_API_KEY) {
    const result = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + process.env.BETA_RESEND_API_KEY, 'Content-Type': 'application/json', 'Idempotency-Key': id },
      body: JSON.stringify({ from: process.env.BETA_MAIL_FROM, to: [to], reply_to: contact, subject, text }),
      signal: AbortSignal.timeout(7000)
    });
    if (!result.ok) throw new Error('Mail provider response ' + result.status);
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
  const number = 'SNAR-' + entry._id.toUpperCase();
  if (kind === 'verify') {
    const url = origin() + '/api/confirm?t=' + verificationToken(entry._id);
    message = [entry.email, 'Bekreft påmeldingen din til SNAR', 'Hei ' + entry.name + '!\n\nBekreft at du vil stå på ventelisten til SNARs Oslo-beta:\n' + url + '\n\nLenken er gyldig i 24 timer.'];
  } else if (kind === 'welcome') {
    const benefit = entry.foundingPosition ? '\n\nDu har sikret deg en av de første 500 plassene. Du får 50 % rabatt på første tur i Oslo-betaen.' : '';
    message = [entry.email, 'Velkommen til ventelisten for SNAR', 'Hei ' + entry.name + '!\n\nDu står nå på ventelisten til SNARs Oslo-beta.\nRegistreringsnummer: ' + number + benefit + '\n\nVi kontakter deg når vi kan tilby deg tilgang.'];
  } else {
    message = [process.env.BETA_ADMIN_EMAIL || contact, 'Ny bekreftet SNAR-betaregistrering', 'En ny påmelding er bekreftet.\nRegistreringsnummer: ' + number + '\nOmråde: ' + entry.area + '\n\nOversikt: ' + origin() + '/admin'];
  }
  try {
    await send(...message, 'snar-beta-' + kind + '-' + entry._id);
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
