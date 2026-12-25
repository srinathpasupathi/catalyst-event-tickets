'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { toUtc, describe, isTimeZone } = require('../functions/event_tickets/lib/time');
const { TABLES } = require('../dev/tables');

const utc = (local, zone) => { const ms = toUtc(local, zone); return ms && new Date(ms).toISOString().slice(0, 16); };

test('clock times become UTC, summer and winter', () => {
  assert.equal(utc('2027-01-15T19:00', 'Europe/Berlin'), '2027-01-15T18:00');
  assert.equal(utc('2027-07-15T19:00', 'Europe/Berlin'), '2027-07-15T17:00');
  assert.equal(utc('2027-07-15T19:00', 'Asia/Kolkata'), '2027-07-15T13:30');
  assert.equal(utc('2027-07-15T00:00', 'Pacific/Auckland'), '2027-07-14T12:00');
  assert.equal(utc('2027-07-15T23:59', 'America/Los_Angeles'), '2027-07-16T06:59');
});

test('the nights when the clocks change', () => {
  assert.equal(utc('2027-03-28T02:30', 'Europe/Berlin'), null, 'this time is skipped');
  assert.equal(utc('2027-03-28T03:00', 'Europe/Berlin'), '2027-03-28T01:00');
  assert.equal(utc('2027-10-31T02:30', 'Europe/Berlin'), '2027-10-31T00:30', 'the first of two');
  assert.equal(utc('2027-10-31T03:00', 'Europe/Berlin'), '2027-10-31T02:00');
  assert.equal(describe(Date.parse('2027-10-31T00:30Z'), 'Europe/Berlin').utcOffset, '+02:00');
  assert.equal(describe(Date.parse('2027-01-31T00:30Z'), 'America/St_Johns').utcOffset, '-03:30');
});

test('dates and zones that do not exist are refused', () => {
  for (const value of ['2027-02-30T10:00', '2027-13-01T10:00', '2027-01-01T25:00', '2027-01-01', '', null, 5]) assert.equal(toUtc(value, 'Europe/Berlin'), null);
  for (const zone of ['Mars/Base', '+02:00', '', undefined, 5]) assert.equal(isTimeZone(zone), false, String(zone));
});

test('the store always passes the app and the scope, and nothing uses a conditional update', () => {
  const lib = path.join(__dirname, '../functions/event_tickets/lib');
  const code = fs.readdirSync(lib).map((name) => fs.readFileSync(path.join(lib, name), 'utf8')).join('\n');
  assert.deepEqual(code.match(/new Datastore\([^)]*\)/g), ['new Datastore(app)']);
  assert.deepEqual(code.match(/zcAuth\.init\([^)]*\)/g), ["zcAuth.init(req, { scope: 'admin' })"]);
  assert.doesNotMatch(code, /`UPDATE /);
});

test('no table needs more unique VarChar columns than Data Store accepts by default', () => {
  for (const [name, columns] of Object.entries(TABLES)) {
    assert.ok(Object.values(columns).filter((c) => c.unique && !c.number).length <= 2, name);
  }
});
