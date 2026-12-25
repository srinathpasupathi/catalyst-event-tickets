'use strict';
// Clock times at the event, turned into UTC and back. No library needed.

const PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/;
const DAY = 24 * 60 * 60 * 1000;

function isTimeZone(name) {
  try {
    new Intl.DateTimeFormat('en', { timeZone: name });
    // "+02:00" is accepted by Intl, but it does not know summer time.
    return typeof name === 'string' && /^[A-Za-z]/.test(name) && name.length <= 60;
  } catch {
    return false;
  }
}

/** 1803931200000 at Europe/Berlin -> "2027-03-01T17:00" */
function toLocal(ms, timeZone) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
  }).formatToParts(ms);
  const get = (type) => parts.find((p) => p.type === type).value;
  return `${get('year')}-${get('month')}-${get('day')}T${get('hour')}:${get('minute')}`;
}

const offsetAt = (ms, timeZone) => Date.parse(`${toLocal(ms, timeZone)}Z`) - Math.floor(ms / 60000) * 60000;

/**
 * The UTC time of a clock time, or null if the clocks skip it on that day (or the
 * date does not exist). A time that happens twice gives the first one.
 */
function toUtc(local, timeZone) {
  if (typeof local !== 'string' || !PATTERN.test(local)) return null;
  const asUtc = Date.parse(`${local}Z`);
  if (Number.isNaN(asUtc)) return null;
  const found = [asUtc - DAY, asUtc + DAY]
    .map((around) => asUtc - offsetAt(around, timeZone))
    .filter((ms) => toLocal(ms, timeZone) === local);
  return found.length ? Math.min(...found) : null;
}

/** { utc, local, utcOffset } for an answer. */
function describe(ms, timeZone) {
  const minutes = offsetAt(ms, timeZone) / 60000;
  const two = (n) => String(n).padStart(2, '0');
  const size = Math.abs(minutes);
  return {
    utc: new Date(ms).toISOString(),
    local: toLocal(ms, timeZone),
    utcOffset: `${minutes < 0 ? '-' : '+'}${two(Math.floor(size / 60))}:${two(size % 60)}`,
  };
}

module.exports = { isTimeZone, toUtc, toLocal, describe };
