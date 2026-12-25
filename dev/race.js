'use strict';
// STAFF_KEY=... npm run race -- https://YOUR_APP_DOMAIN/server/event_tickets
// Makes one event on your deployment and tries to break it:
// 1. 20 people want 5 seats at the same moment. 5 may get one.
// 2. One ticket is scanned 10 times at the same moment. One scan may succeed.
// 3. A ticket is cancelled and scanned at the same moment. One of the two may happen.
// The event and its made-up people stay in your tables.
const crypto = require('node:crypto');

const PEOPLE = 20;
const SEATS = 5;
const SCANS = 10;
const base = (process.argv[2] || '').replace(/\/+$/, '');
const staffKey = process.env.STAFF_KEY || '';

async function call(path, body, isStaff) {
  const response = await fetch(base + path, {
    method: body ? 'POST' : 'GET',
    headers: { 'Content-Type': 'application/json', ...(isStaff && { 'x-staff-key': staffKey }) },
    body: body && JSON.stringify(body),
  });
  return { status: response.status, body: await response.json().catch(() => ({})) };
}
// 429 comes from Catalyst before the function runs, 503 from the function when it is busy.
const isBusy = (answer) => answer.status === 429 || answer.status === 503;
async function patiently(...args) {
  for (let attempt = 1; ; attempt++) {
    const answer = await call(...args);
    if (!isBusy(answer) || attempt === 8) return answer;
    await new Promise((resolve) => { setTimeout(resolve, attempt * 400 * (1 + Math.random())); });
  }
}
const newCode = () => [...crypto.randomBytes(16)].map((b) => '0123456789ABCDEFGHJKMNPQRSTVWXYZ'[b % 32]).join('');

async function main() {
  if (!/^https?:\/\//.test(base) || !staffKey) throw new Error('Usage: STAFF_KEY=... npm run race -- https://YOUR_APP_DOMAIN/server/event_tickets');
  const id = `race-${crypto.randomBytes(5).toString('hex')}`;
  const day = new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10);
  const made = await patiently('/staff/events', {
    id, title: 'Race test', venue: 'Nowhere', timeZone: 'UTC', starts: `${day}T19:00`, ends: `${day}T21:00`, seats: SEATS, waiting: PEOPLE,
  }, true);
  if (made.status !== 201) throw new Error(`Could not create the event: ${made.status} ${made.body.error || ''}`);

  const people = Array.from({ length: PEOPLE }, (_, i) => ({ name: `Race test ${i}`, email: `race${i}@example.com`, code: newCode() }));
  const register = (person, how = call) => how(`/events/${id}/register`, person);
  const first = await Promise.all(people.map((person) => register(person)));
  const throttled = first.filter(isBusy).length;
  // Whoever was turned away tries again with the same code, as the page does.
  for (const [i, answer] of first.entries()) if (isBusy(answer) || answer.status >= 500) await register(people[i], patiently);

  const { people: list = [] } = (await patiently(`/staff/events/${id}/people`, undefined, true)).body;
  const seated = list.filter((p) => p.status === 'seat').length;
  const places = list.map((p) => p.place).join() === people.map((_, i) => i + 1).join();
  console.log(`${PEOPLE} people, ${SEATS} seats: ${PEOPLE - throttled} answered at once, ${throttled} busy and sent again, ${seated} have a seat, ${list.length} on the list`);

  const ticketed = [];
  for (const person of people) if ((await patiently('/ticket', { code: person.code })).body.status === 'seat') ticketed.push(person);
  const scans = await Promise.all(Array.from({ length: SCANS }, () => call('/staff/check-in', { event: id, code: ticketed[0].code }, true)));
  const letIn = scans.filter((s) => s.status === 200).length;
  const refused = scans.filter((s) => s.body.error === 'already_in').length;
  console.log(`one ticket scanned ${SCANS} times: ${letIn} let in, ${refused} already in, ${SCANS - letIn - refused} other`);

  let both = 0;
  let clear = 0;
  for (const { code } of ticketed.slice(1)) {
    const [cancelled, entered] = await Promise.all([call('/ticket/cancel', { code }), call('/staff/check-in', { event: id, code }, true)]);
    if (cancelled.status === 200 && entered.status === 200) both += 1;
    if ([cancelled.status, entered.status].sort().join() === '200,409') clear += 1;
  }
  console.log(`cancel against check-in, ${ticketed.length - 1} times: ${clear} clear, ${both} both happened`);

  const broken = seated > SEATS || ticketed.length > SEATS || letIn > 1 || both > 0;
  // Only requests that reached the function took part in the race.
  const proven = seated === SEATS && ticketed.length === SEATS && places && PEOPLE - throttled >= 2 && letIn === 1 && refused >= 1 && clear >= 1;
  console.log(broken ? 'PROBLEM: a limit was broken' : proven ? 'OK: every limit held' : 'NOT PROVEN: too few clear answers, run it again');
  console.log(`The test event is ${id}. Delete its rows in the console when you no longer need them.`);
  process.exitCode = proven && !broken ? 0 : 1;
}

main().catch((err) => { console.error(err.message); process.exitCode = 1; });
