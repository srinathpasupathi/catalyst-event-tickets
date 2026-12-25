'use strict';
// The real handler and the real @zcatalyst packages, against a fake Catalyst API.
const crypto = require('node:crypto');
const http = require('node:http');
const { createFakeCatalyst, catalystHeaders } = require('../dev/fake-catalyst');
const { TABLES } = require('../dev/tables');
const { createHandler } = require('../functions/event_tickets/lib/app');

const STORE = require.resolve('../functions/event_tickets/lib/store');
const STAFF_KEY = 'test-staff-key-with-32-characters';
const START = Date.parse('2027-06-18T17:00:00Z'); // 19:00 in Berlin

async function startApp(t, { tables = structuredClone(TABLES), staffKey = STAFF_KEY } = {}) {
  const fake = createFakeCatalyst({ tables });
  await fake.start();
  delete require.cache[STORE]; // It remembers that the unique columns were checked.
  const app = { fake, clock: START - 86400000, logged: [] };
  const handler = createHandler({
    getStore: require(STORE).getStore, staffKey, now: () => app.clock, log: { error: (line) => app.logged.push(line) },
  });
  const server = http.createServer((req, res) => {
    Object.assign(req.headers, catalystHeaders);
    handler(req, res);
  });
  await new Promise((resolve) => { server.listen(0, '127.0.0.1', resolve); });
  app.base = `http://127.0.0.1:${server.address().port}`;
  t.after(async () => {
    server.closeAllConnections();
    await new Promise((resolve) => { server.close(resolve); });
    await fake.stop();
  });

  app.call = async (method, route, body, headers = {}) => {
    const response = await fetch(app.base + route, {
      method,
      headers: { ...(body !== undefined && { 'Content-Type': 'application/json' }), ...headers },
      body: typeof body === 'string' ? body : body && JSON.stringify(body),
    });
    return { status: response.status, headers: response.headers, body: await response.json() };
  };
  app.staff = (method, route, body) => app.call(method, `/staff${route}`, body, { 'x-staff-key': STAFF_KEY });
  app.addEvent = (change) => app.staff('POST', '/events', {
    id: 'meetup', title: 'Summer meetup', venue: 'Town hall', timeZone: 'Europe/Berlin', starts: '2027-06-18T19:00', ends: '2027-06-18T22:00', seats: 3, waiting: 10, ...change,
  });
  app.register = (person, code = newCode(), event = 'meetup') => app.call('POST', `/events/${event}/register`, { name: person, email: `${person}@example.com`, code })
    .then((answer) => ({ ...answer, code }));
  app.ticket = async (code) => (await app.call('POST', '/ticket', { code })).body;
  app.cancel = (code) => app.call('POST', '/ticket/cancel', { code });
  app.checkIn = (code, event = 'meetup') => app.staff('POST', '/check-in', { event, code });
  return app;
}

function newCode() {
  return [...crypto.randomBytes(16)].map((b) => '0123456789ABCDEFGHJKMNPQRSTVWXYZ'[b % 32]).join('').replace(/(.{4})(?=.)/g, '$1-');
}
const isInsert = (table) => ({ method, path }) => method === 'POST' && path === `/table/${table}/row`;
// Holds back matching calls until `count` of them are waiting, so that they really overlap.
function hold(matches, count) {
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  let waiting = 0;
  return async (call) => { if (matches(call)) { if (++waiting >= count) release(); await gate; } };
}

module.exports = { startApp, newCode, isInsert, hold, STAFF_KEY, START, TABLES };
