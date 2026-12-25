'use strict';
const crypto = require('crypto');
const QRCode = require('qrcode');
const { createTickets } = require('./tickets');
const { parseCode, sha256 } = require('./input');
const { AppError, isBusy } = require('./errors');

const MAX_BODY_BYTES = 8 * 1024;

function createHandler({ getStore, staffKey, now, log = console }) {
  const open = async (req) => createTickets({ store: await getStore(req), now, log });

  // Names and email addresses are only behind this check.
  function checkStaff(req) {
    if (typeof staffKey !== 'string' || staffKey.length < 24) throw new Error('STAFF_KEY is missing or shorter than 24 characters');
    const given = Buffer.from(sha256(String(req.headers['x-staff-key'] || '')));
    if (!crypto.timingSafeEqual(given, Buffer.from(sha256(staffKey)))) throw new AppError(401, 'wrong_key', 'Wrong staff key');
  }

  // The code comes from the caller and is not stored, so only a ticket with a seat gets it back as a picture.
  async function withQr(ticket, code) {
    if (ticket.status !== 'seat') return ticket;
    const svg = await QRCode.toString(parseCode(code).text, { type: 'svg', margin: 4, errorCorrectionLevel: 'M' });
    return { ...ticket, code: parseCode(code).text, qrSvg: svg };
  }

  async function route(req) {
    const url = new URL(req.url, 'http://local');
    const path = url.pathname.replace(/\/+$/, '');
    if (/^\/staff(\/|$)/.test(path)) checkStaff(req);
    const [, eventId, action] = /^\/events\/([^/]+)(\/register)?$/.exec(path) || [];
    const [, listId] = /^\/staff\/events\/([^/]+)\/people$/.exec(path) || [];

    if (req.method === 'GET') {
      if (eventId && !action) return [200, await (await open(req)).publicEvent(eventId)];
      if (path === '/staff/events') return [200, await (await open(req)).events()];
      if (listId) return [200, await (await open(req)).people(listId)];
    }
    if (req.method === 'POST') {
      if (eventId && action) {
        const body = await readJson(req);
        const { created, ticket } = await (await open(req)).register(eventId, body);
        return [created ? 201 : 200, await withQr(ticket, body.code)];
      }
      // The code is the key to a ticket. It travels in the body, because addresses
      // end up in access logs and browser history.
      if (path === '/ticket') {
        const body = await readJson(req);
        return [200, await withQr(await (await open(req)).ticket(body), body.code)];
      }
      if (path === '/ticket/cancel') return [200, await (await open(req)).cancel(await readJson(req))];
      if (path === '/staff/events') return [201, await (await open(req)).createEvent(await readJson(req))];
      if (path === '/staff/check-in') return [200, await (await open(req)).checkIn(await readJson(req))];
      if (path === '/staff/cancel') return [200, await (await open(req)).staffCancel(await readJson(req))];
    }
    throw new AppError(404, 'not_found', 'No such route');
  }

  return async (req, res) => {
    try {
      const [status, body] = await route(req);
      return send(res, status, body);
    } catch (err) {
      if (err instanceof AppError) return send(res, err.status, { error: err.code, message: err.message, ...err.details });
      // The SDK rejects with plain objects that can hold request headers. Log chosen fields only.
      // For an answer it could not parse, the message can be that answer, with names in it.
      const code = String((err && err.code) || '');
      log.error(`event_tickets failed: ${(err && err.statusCode) || ''} ${code} ${/UNPARSABLE/.test(code) ? '' : err && err.message}`);
      if (isBusy(err)) {
        res.setHeader('Retry-After', '2');
        return send(res, 503, { error: 'busy', message: 'Too many requests at once. Please try again.' });
      }
      return send(res, 500, { error: 'server_error', message: 'Something went wrong. It is safe to try again.' });
    }
  };
}

async function readJson(req) {
  // A form on another site cannot send this content type without a CORS preflight.
  if (!/^application\/json\b/i.test(req.headers['content-type'] || '')) {
    throw new AppError(415, 'not_json', 'Send Content-Type: application/json');
  }
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size <= MAX_BODY_BYTES) chunks.push(chunk);
  }
  if (size > MAX_BODY_BYTES) throw new AppError(413, 'too_large', 'Body is too large');
  let body;
  try {
    body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw new AppError(400, 'invalid_json', 'Body is not valid JSON');
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new AppError(400, 'invalid_json', 'Body must be a JSON object');
  return body;
}

function send(res, status, body) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
  res.end(JSON.stringify(body));
}

module.exports = { createHandler };
