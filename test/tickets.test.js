'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const jsQR = require('jsqr');
const { startApp, newCode, isInsert, hold, START, TABLES } = require('./helpers');

const sorted = (answers) => answers.map((a) => a.status).sort();

test('register, show the ticket, get in', async (t) => {
  const app = await startApp(t);
  assert.equal((await app.addEvent()).status, 201);
  const { status, body, code } = await app.register('ana');
  assert.equal(status, 201);
  assert.equal(body.status, 'seat');
  assert.equal(body.event.starts.utc, '2027-06-18T17:00:00.000Z');
  assert.equal(body.event.starts.utcOffset, '+02:00');
  assert.equal(readQr(body.qrSvg), code, 'the picture holds the code');
  assert.equal((await app.ticket(code.toLowerCase().replaceAll('-', ' '))).status, 'seat', 'typed in another way');
  const entry = await app.checkIn(code);
  assert.deepEqual([entry.status, entry.body], [200, { status: 'let_in', name: 'ana' }]);
  assert.equal((await app.ticket(code)).status, 'used');
});

// Reads the picture back the way a scanner would.
function readQr(svg) {
  const size = Number(/viewBox="0 0 (\d+) /.exec(svg)[1]);
  const scale = 4;
  const pixels = new Uint8ClampedArray((size * scale) ** 2 * 4).fill(255);
  let x = 0;
  let y = 0;
  for (const [, command, a, b] of /stroke="#000000" d="([^"]*)"/.exec(svg)[1].matchAll(/([Mmh])([\d.]+)(?: ([\d.]+))?/g)) {
    if (command === 'M') [x, y] = [Number(a), Number(b)];
    if (command === 'm') x += Number(a);
    if (command !== 'h') continue;
    for (let py = (y - 0.5) * scale; py < (y + 0.5) * scale; py++) {
      for (let px = x * scale; px < (x + Number(a)) * scale; px++) pixels.fill(0, (py * size * scale + px) * 4, (py * size * scale + px) * 4 + 3);
    }
    x += Number(a);
  }
  return jsQR(pixels, size * scale, size * scale).data;
}

test('race: 20 people want 5 seats at once, 5 get one and 4 wait', async (t) => {
  for (let round = 0; round < 3; round++) {
    const app = await startApp(t);
    await app.addEvent({ seats: 5, waiting: 4 });
    app.fake.intercept = hold(isInsert('Registrations'), 20);
    const answers = await Promise.all(Array.from({ length: 20 }, (_, i) => app.register(`p${i}`)));
    assert.deepEqual(sorted(answers), [...Array(9).fill(201), ...Array(11).fill(409)]);
    const has = (status) => answers.filter((a) => a.body.status === status);
    assert.equal(has('seat').length, 5);
    assert.deepEqual(has('waiting').map((a) => a.body.waitingNumber).sort(), [1, 2, 3, 4]);
    assert.ok(answers.filter((a) => a.status === 409).every((a) => a.body.error === 'full'));
    const places = app.fake.rows.Registrations.map((r) => Number(r.place_no)).sort((a, b) => a - b);
    assert.deepEqual(places, [1, 2, 3, 4, 5, 6, 7, 8, 9], 'no place is shared or left out');
    const { body } = await app.call('GET', '/events/meetup');
    assert.deepEqual([body.seatsFree, body.waitingFree], [0, 0]);
  }
});

test('race: people cancel while others register, and nobody gets a seat too many', async (t) => {
  const app = await startApp(t);
  await app.addEvent({ seats: 4, waiting: 30 });
  const first = [];
  for (let i = 0; i < 6; i++) first.push(await app.register(`first${i}`));
  const answers = await Promise.all([
    ...first.slice(0, 3).map((a) => app.cancel(a.code)),
    ...Array.from({ length: 10 }, (_, i) => app.register(`late${i}`)),
  ]);
  assert.ok(answers.every((a) => a.status < 300));
  const list = (await app.staff('GET', '/events/meetup/people')).body.people.filter((p) => p.status !== 'cancelled');
  assert.equal(list.length, 13);
  assert.deepEqual(list.map((p) => p.status), [...Array(4).fill('seat'), ...Array(9).fill('waiting')], 'the lowest numbers have the seats');
  let let_in = 0;
  for (const a of [...first, ...answers.slice(3)]) if ((await app.checkIn(a.code)).status === 200) let_in++;
  assert.equal(let_in, 4);
});

test('the waiting list moves up in order when somebody cancels', async (t) => {
  const app = await startApp(t);
  await app.addEvent({ seats: 2, waiting: 3 });
  const [a, b, c, d, e] = [await app.register('a'), await app.register('b'), await app.register('c'), await app.register('d'), await app.register('e')];
  assert.equal((await app.register('f')).body.error, 'full');
  assert.deepEqual([c, d, e].map((x) => x.body.waitingNumber), [1, 2, 3]);
  assert.equal(c.body.qrSvg, undefined, 'no ticket picture while waiting');
  const early = await app.checkIn(c.code);
  assert.deepEqual([early.status, early.body.error], [409, 'waiting']);

  assert.equal((await app.cancel(d.code)).status, 200, 'somebody in the middle leaves');
  assert.equal((await app.ticket(e.code)).waitingNumber, 2);
  assert.equal((await app.cancel(a.code)).status, 200);
  assert.equal((await app.ticket(c.code)).status, 'seat');
  assert.match((await app.ticket(c.code)).qrSvg, /<svg/);
  assert.equal((await app.ticket(e.code)).waitingNumber, 1);
  assert.equal((await app.ticket(b.code)).status, 'seat', 'nobody loses a seat');
  assert.equal((await app.checkIn(c.code)).status, 200);
  assert.equal((await app.register('f')).body.waitingNumber, 2);
});

test('the same person gets the same ticket, never a second one', async (t) => {
  const app = await startApp(t);
  await app.addEvent();
  const first = await app.register('ana');
  const again = await app.register('ana', first.code);
  assert.equal(again.status, 200);
  assert.deepEqual(again.body, first.body);
  const other = await app.call('POST', '/events/meetup/register', { name: 'Ana', email: ' ANA@Example.com ', code: newCode() });
  assert.deepEqual([other.status, other.body.error], [409, 'already_registered']);
  assert.doesNotMatch(JSON.stringify(other.body), /[0-9A-Z]{4}-[0-9A-Z]{4}/);
  assert.equal((await app.register('ben', first.code)).body.error, 'code_used');
  app.clock = START + 1;
  assert.equal((await app.register('ana', first.code)).status, 200, 'a repeat still works after the start');
  assert.equal(app.fake.rows.Registrations.length, 1);
});

test('race: one person registers 10 times at once, with one code and with ten', async (t) => {
  for (const sameCode of [true, false]) {
    const app = await startApp(t);
    await app.addEvent({ seats: 50 });
    app.fake.intercept = hold(isInsert('Registrations'), 10);
    const code = newCode();
    const answers = await Promise.all(Array.from({ length: 10 }, () => app.register('ana', sameCode ? code : newCode())));
    assert.equal(answers.filter((a) => a.status === 201).length, 1);
    assert.deepEqual(new Set(sorted(answers).filter((s) => s !== 201)), new Set([sameCode ? 200 : 409]));
    assert.equal(app.fake.rows.Registrations.length, 1);
  }
});

test('race: one code for two people at once still lets one person in', async (t) => {
  const app = await startApp(t);
  await app.addEvent();
  const code = newCode();
  app.fake.intercept = hold(isInsert('Registrations'), 2);
  await Promise.all([app.register('ana', code), app.register('ben', code)]);
  app.fake.intercept = async () => undefined;
  const { people } = (await app.staff('GET', '/events/meetup/people')).body;
  const answers = [];
  for (let i = 0; i < 6; i++) answers.push(await app.checkIn(code));
  assert.deepEqual(answers.map((a) => a.status), [200, 409, 409, 409, 409, 409]);
  assert.deepEqual(new Set(answers.map((a) => a.body.name)), new Set([people[0].name]));
  assert.equal((await app.register('cem', code)).body.error, 'code_used');
});

test('somebody who cancelled can come back, at the end of the line', async (t) => {
  const app = await startApp(t);
  await app.addEvent({ seats: 1 });
  const ana = await app.register('ana');
  await app.register('ben');
  await app.cancel(ana.code);
  assert.equal((await app.register('ana', ana.code)).body.error, 'code_used');
  const back = await app.register('ana');
  assert.deepEqual([back.status, back.body.waitingNumber], [201, 1]);
  assert.equal((await app.register('ana')).body.error, 'already_registered');
});

test('race: a ticket scanned 20 times at once lets one person in', async (t) => {
  const app = await startApp(t);
  await app.addEvent();
  const { code } = await app.register('ana');
  app.fake.intercept = hold(isInsert('TicketEndings'), 20);
  app.clock = Date.parse('2027-06-18T16:45:10Z');
  const answers = await Promise.all(Array.from({ length: 20 }, () => app.checkIn(code)));
  assert.deepEqual(sorted(answers), [200, ...Array(19).fill(409)]);
  const refused = answers.find((a) => a.status === 409).body;
  assert.equal(refused.error, 'already_in');
  assert.match(refused.message, /18:45 on 2027-06-18/, 'the time at the event');
});

test('race: cancel against check-in, exactly one of them happens', async (t) => {
  const seen = new Set();
  for (let round = 0; round < 25; round++) {
    const app = await startApp(t);
    await app.addEvent({ seats: 1 });
    const { code } = await app.register('ana');
    const next = await app.register('ben');
    app.fake.intercept = hold(isInsert('TicketEndings'), 2);
    const [cancelled, entered] = await Promise.all([app.cancel(code), app.checkIn(code)]);
    assert.deepEqual(sorted([cancelled, entered]), [200, 409]);
    assert.equal(app.fake.rows.TicketEndings.length, 1);
    app.fake.intercept = async () => undefined;
    const ben = (await app.ticket(next.code)).status;
    if (cancelled.status === 200) {
      assert.equal(entered.body.error, 'cancelled');
      assert.equal(ben, 'seat');
    } else {
      assert.equal(cancelled.body.error, 'already_in');
      assert.equal(ben, 'waiting', 'the seat is taken by somebody inside');
    }
    seen.add(cancelled.status);
  }
  assert.equal(seen.size, 2, 'both orders were tried');
});

for (const [name, table, status, act] of [
  ['event', 'Events', 201, (app) => app.addEvent({ id: 'other' })],
  ['registration', 'Registrations', 201, (app) => app.register('ben')],
  ['check-in', 'TicketEndings', 200, (app, code) => app.checkIn(code)],
  ['cancellation', 'TicketEndings', 200, (app, code) => app.cancel(code)],
]) {
  test(`a lost answer to the ${name} is not taken for a duplicate`, async (t) => {
    const app = await startApp(t);
    await app.addEvent();
    const { code } = await app.register('ana');
    let sent = 0;
    app.fake.intercept = async (call) => (isInsert(table)(call) && ++sent === 1 ? 'drop' : undefined);
    const before = app.fake.rows[table].length;
    assert.equal((await act(app, code)).status, status);
    assert.ok(sent > 1, 'the SDK sent it again');
    assert.equal(app.fake.rows[table].length, before + 1);
  });
}

test('a busy Data Store: short trouble is hidden, long trouble is 503', async (t) => {
  const app = await startApp(t);
  await app.addEvent();
  let refused = 0;
  app.fake.intercept = async () => (++refused <= 2 ? { status: 429, code: 'TOO_MANY_REQUESTS' } : undefined);
  assert.equal((await app.register('ana')).status, 201);
  app.fake.intercept = async () => ({ status: 429, code: 'TOO_MANY_REQUESTS' });
  const answer = await app.register('ben');
  assert.deepEqual([answer.status, answer.body.error, answer.headers.get('retry-after')], [503, 'busy', '2']);
});

test('other failures give 500 without inside information, and a repeat works', async (t) => {
  const app = await startApp(t);
  await app.addEvent();
  app.fake.intercept = async (call) => (isInsert('Registrations')(call) ? { status: 500, code: 'INTERNAL_SERVER_ERROR' } : undefined);
  const answer = await app.register('ana');
  assert.equal(answer.status, 500);
  assert.doesNotMatch(JSON.stringify(answer.body), /INTERNAL|Injected/);
  assert.match(app.logged.join(), /INTERNAL_SERVER_ERROR/);
  assert.doesNotMatch(app.logged.join(), /ana|admin/);
  app.fake.intercept = async () => undefined;
  assert.equal((await app.register('ana', answer.code)).status, 201);
});

test('an answer that is not JSON does not put names into the log', async (t) => {
  const app = await startApp(t);
  await app.addEvent();
  await app.register('ana');
  app.fake.intercept = async () => 'garbage';
  assert.equal((await app.staff('GET', '/events/meetup/people')).status, 500);
  assert.match(app.logged.join(), /event_tickets failed/);
  assert.doesNotMatch(app.logged.join(), /html|meetup|ana/);
});

test('a missing table is a server error, not "no such event"', async (t) => {
  const { Events, ...rest } = structuredClone(TABLES);
  const app = await startApp(t, { tables: rest });
  assert.equal((await app.call('GET', '/events/meetup')).status, 500);
});

test('nothing is saved while a unique column is not unique', async (t) => {
  for (const [table, column] of [['Registrations', 'seat_key'], ['Registrations', 'person_key'], ['Events', 'event_id']]) {
    const tables = structuredClone(TABLES);
    tables[table][column].unique = false;
    const app = await startApp(t, { tables });
    assert.equal((await app.addEvent()).status, 500);
    assert.match(app.logged.join(), new RegExp(`${table}.${column} must exist`));
  }
});

test('the code is stored as a hash only, and is not logged', async (t) => {
  const app = await startApp(t);
  await app.addEvent();
  const { code } = await app.register('ana');
  await app.checkIn(code);
  const plain = code.replaceAll('-', '');
  const stored = JSON.stringify(app.fake.rows);
  assert.ok(!stored.includes(plain) && !stored.includes(code));
  assert.ok(stored.includes(crypto.createHash('sha256').update(plain).digest('hex')));
  assert.ok(!JSON.stringify(app.fake.log).includes(plain));
});

test('names and addresses need the staff key, and go away on cancelling', async (t) => {
  const app = await startApp(t);
  await app.addEvent();
  const { code } = await app.register('ana');
  assert.doesNotMatch(JSON.stringify((await app.call('GET', '/events/meetup')).body), /ana/);
  for (const [method, route, body] of [
    ['GET', '/events'], ['GET', '/events/meetup/people'], ['GET', '/nothing'], ['POST', '/events', {}], ['POST', '/check-in', { event: 'meetup', code }], ['POST', '/cancel', {}],
  ]) {
    for (const headers of [{}, { 'x-staff-key': 'wrong' }]) {
      assert.equal((await app.call(method, `/staff${route}`, body, headers)).status, 401, `${method} ${route}`);
    }
  }
  assert.equal((await app.call('GET', '//staff/events/meetup/people')).status, 404);
  assert.equal((await app.staff('GET', '/events/meetup/people')).body.people[0].email, 'ana@example.com');
  await app.cancel(code);
  assert.doesNotMatch(JSON.stringify(app.fake.rows.Registrations), /ana/);
  assert.deepEqual(Object.keys((await app.staff('GET', '/events/meetup/people')).body.people[0]), ['id', 'place', 'status']);
});

test('without a proper staff key in the settings, staff routes stay shut', async (t) => {
  for (const staffKey of [null, '', 'short']) {
    const app = await startApp(t, { staffKey });
    assert.equal((await app.call('GET', '/staff/events', undefined, { 'x-staff-key': staffKey || '' })).status, 500);
  }
});

test('staff can let in and cancel by hand, also after the start', async (t) => {
  const app = await startApp(t);
  await app.addEvent({ seats: 1 });
  const ana = await app.register('ana');
  const ben = await app.register('ben');
  const list = (await app.staff('GET', '/events/meetup/people')).body.people;
  app.clock = START + 60000;
  assert.equal((await app.cancel(ana.code)).body.error, 'closed');
  assert.equal((await app.staff('POST', '/cancel', { event: 'meetup', id: list[0].id })).status, 200, 'ana did not come');
  assert.equal((await app.staff('POST', '/check-in', { event: 'meetup', id: list[1].id })).body.name, 'ben');
  assert.equal((await app.checkIn(ben.code)).body.error, 'already_in');
});

test('tickets of another event and unknown codes are refused', async (t) => {
  const app = await startApp(t);
  await app.addEvent();
  await app.addEvent({ id: 'other' });
  const { code } = await app.register('ana', newCode(), 'other');
  assert.equal((await app.checkIn(code)).body.error, 'other_event');
  assert.equal((await app.checkIn(newCode())).status, 404);
  assert.equal((await app.checkIn('ABC')).status, 400);
  assert.equal((await app.checkIn(code, 'other')).status, 200);
});

test('registration closes when the event starts, in the time zone of the event', async (t) => {
  const app = await startApp(t);
  await app.addEvent({ timeZone: 'Asia/Kolkata' });
  const start = Date.parse('2027-06-18T13:30:00Z');
  app.clock = start - 1;
  assert.equal((await app.register('ana')).status, 201);
  app.clock = start;
  assert.equal((await app.register('ben')).body.error, 'closed');
  assert.equal((await app.call('GET', '/events/meetup')).body.open, false);
});

test('the list is complete beyond 300 rows', async (t) => {
  const app = await startApp(t);
  await app.addEvent({ seats: 400 });
  for (let i = 1; i <= 650; i++) {
    const id = crypto.randomUUID();
    app.fake.rows.Registrations.push({
      ROWID: String(9999 - i), seat_key: `meetup:${i}`, code_hash: `c${i}`, person_key: `p${i}.1`, registration_id: id, event_id: 'meetup',
      place_no: String(i), person_hash: `p${i}`, turn_no: '1', person_name: `n${i}`, person_email: 'x@example.com', registered_ms: '1',
    });
    if (i <= 310) app.fake.rows.TicketEndings.push({ ROWID: String(i), registration_id: id, event_id: 'meetup', place_no: String(i), ending_kind: 'cancelled', ended_ms: '1' });
  }
  const { people } = (await app.staff('GET', '/events/meetup/people')).body;
  assert.equal(people.length, 650);
  assert.equal(people.filter((p) => p.status === 'seat').length, 340);
  assert.equal(people.filter((p) => p.status === 'cancelled').length, 310);
});

test('bad input is refused before anything is saved', async (t) => {
  const app = await startApp(t);
  for (const change of [
    { id: 'A B' }, { id: "x' OR 1" }, { title: '' }, { title: 'x'.repeat(101) }, { venue: 7 }, { timeZone: 'Mars/Base' }, { timeZone: '+02:00' },
    { starts: '2027-02-30T10:00' }, { starts: '2020-01-01T10:00' }, { ends: '2027-06-18T19:00' }, { seats: 0 }, { seats: '5' }, { seats: 2001 }, { waiting: -1 },
  ]) assert.equal((await app.addEvent(change)).status, 400, JSON.stringify(change));
  assert.equal(app.fake.rows.Events.length, 0);
  await app.addEvent();
  assert.equal((await app.addEvent()).body.error, 'event_exists');
  const good = { name: 'Ana', email: 'ana@example.com', code: newCode() };
  for (const change of [
    { name: '' }, { name: 'x'.repeat(101) }, { email: 'ana' }, { email: `${'x'.repeat(200)}@example.com` }, { code: undefined }, { code: '1234' }, { code: 'U'.repeat(16) },
  ]) assert.equal((await app.call('POST', '/events/meetup/register', { ...good, ...change })).status, 400, JSON.stringify(change));
  assert.equal((await app.call('POST', '/events/meetup/register', '{')).status, 400);
  assert.equal((await app.call('POST', '/events/meetup/register', '[]')).status, 400);
  assert.equal((await app.call('POST', '/events/meetup/register', JSON.stringify(good), { 'Content-Type': 'text/plain' })).status, 415);
  assert.equal((await app.call('POST', '/events/meetup/register', { ...good, name: 'x'.repeat(9000) })).status, 413);
  assert.equal((await app.call('POST', "/events/x'%20OR%201/register", good)).status, 400);
  assert.equal((await app.call('POST', '/events/nothing/register', good)).status, 404);
  assert.equal(app.fake.rows.Registrations.length, 0);
});
