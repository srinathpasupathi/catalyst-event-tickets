'use strict';
// Checks everything that comes from outside. No I/O.
const crypto = require('crypto');
const { AppError } = require('./errors');
const { isTimeZone, toUtc } = require('./time');

const bad = (message) => new AppError(400, 'invalid_input', message);
const sha256 = (value) => crypto.createHash('sha256').update(value).digest('hex');

function parseText(value, name, max) {
  if (typeof value !== 'string') throw bad(`${name} is required`);
  const clean = value.normalize('NFC').replace(/[\p{Cc}\p{Cf}]/gu, ' ').trim();
  if (!clean) throw bad(`${name} is required`);
  if (clean.length > max) throw bad(`${name} can have at most ${max} characters`);
  return clean;
}

function parseEventId(value) {
  // Lower case only: a query ignores case, a unique column does not.
  if (typeof value !== 'string' || !/^[a-z0-9][a-z0-9-]{1,39}$/.test(value)) {
    throw bad('The event ID needs 2 to 40 characters: a-z, 0-9 and hyphens');
  }
  return value;
}

function parseCount(value, name, min, max) {
  if (!Number.isInteger(value) || value < min || value > max) throw bad(`${name} must be a whole number from ${min} to ${max}`);
  return value;
}

function parseEvent(body, now) {
  const timeZone = body.timeZone;
  if (!isTimeZone(timeZone)) throw bad('timeZone must be a name such as Europe/Berlin');
  const clock = (name) => {
    const ms = toUtc(body[name], timeZone);
    if (ms === null) throw bad(`${name} must be a clock time that exists at the event, such as 2027-06-18T19:00`);
    return ms;
  };
  const event = {
    eventId: parseEventId(body.id),
    title: parseText(body.title, 'title', 100),
    venue: parseText(body.venue, 'venue', 150),
    timeZone,
    startsAt: clock('starts'),
    endsAt: clock('ends'),
    seats: parseCount(body.seats, 'seats', 1, 2000),
    waiting: parseCount(body.waiting ?? 0, 'waiting', 0, 500),
  };
  if (event.startsAt <= now) throw bad('The event must start in the future');
  if (event.endsAt <= event.startsAt) throw bad('The event must end after it starts');
  return event;
}

function parseEmail(value) {
  const email = parseText(value, 'email', 200).toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw bad('email must be an email address');
  return email;
}

// 16 characters of Crockford base32, which has no I, L, O or U: 80 random bits.
// People type this at the door, so forgive case, spaces, hyphens and look-alikes.
function parseCode(value) {
  const code = typeof value === 'string' && value.length <= 40
    ? value.toUpperCase().replace(/[\s-]/g, '').replaceAll('O', '0').replace(/[IL]/g, '1') : '';
  if (!/^[0-9A-HJKMNP-TV-Z]{16}$/.test(code)) throw new AppError(400, 'invalid_code', 'A ticket code has 16 letters and digits');
  return { text: code.match(/.{4}/g).join('-'), hash: sha256(code) };
}

function parseId(value) {
  if (typeof value !== 'string' || !/^[0-9a-f-]{36}$/.test(value)) throw bad('id is not valid');
  return value;
}

module.exports = { parseText, parseEventId, parseEvent, parseEmail, parseCode, parseId, sha256 };
