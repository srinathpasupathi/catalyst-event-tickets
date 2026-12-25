'use strict';
// npm run dev: the pages and the function on this computer, with a fake Catalyst behind
// them. Data is in memory. It only listens on 127.0.0.1.
const http = require('node:http');
const fs = require('node:fs/promises');
const path = require('node:path');
const { createFakeCatalyst, catalystHeaders } = require('./fake-catalyst');
const { TABLES } = require('./tables');

const PORT = Number(process.env.PORT || 3000);
const CLIENT = path.join(__dirname, '..', 'client');
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json' };
const STAFF_KEY = 'only-for-npm-run-dev-1234';

async function main() {
  const fake = createFakeCatalyst({ tables: TABLES });
  await fake.start();
  process.env.STAFF_KEY = STAFF_KEY;
  const api = require('../functions/event_tickets');

  const server = http.createServer(async (req, res) => {
    const { pathname } = new URL(req.url, 'http://local');
    if (pathname.startsWith('/server/event_tickets')) {
      req.url = req.url.slice('/server/event_tickets'.length) || '/';
      Object.assign(req.headers, catalystHeaders);
      return api(req, res);
    }
    if (pathname === '/') return res.writeHead(302, { Location: '/app/index.html?event=demo' }).end();
    const file = path.join(CLIENT, path.normalize(pathname.replace(/^\/app/, '')));
    try {
      if (!file.startsWith(CLIENT + path.sep)) throw new Error('outside client');
      const data = await fs.readFile(file);
      return res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream' }).end(data);
    } catch {
      return res.writeHead(404).end('Not found');
    }
  });
  await new Promise((resolve) => { server.listen(PORT, '127.0.0.1', resolve); });

  const base = `http://127.0.0.1:${PORT}`;
  const day = new Date(Date.now() + 14 * 86400000).toISOString().slice(0, 10);
  await fetch(`${base}/server/event_tickets/staff/events`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-staff-key': STAFF_KEY },
    body: JSON.stringify({
      id: 'demo', title: 'Open workshop evening', venue: 'Town library, first floor', timeZone: 'Europe/Berlin',
      starts: `${day}T19:00`, ends: `${day}T21:00`, seats: 3, waiting: 5,
    }),
  });
  console.log(`Visitors: ${base}/app/index.html?event=demo\nStaff:    ${base}/app/staff.html   key: ${STAFF_KEY}`);
}

main();
