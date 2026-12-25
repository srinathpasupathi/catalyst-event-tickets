// Shared by both pages.
const API = '/server/event_tickets';
export const $ = (id) => document.getElementById(id);

export function notice(message, isBad = false) {
  $('notice').textContent = message;
  $('notice').classList.toggle('bad', isBad);
}

export async function api(path, { body, headers } = {}) {
  let response;
  for (let attempt = 1; ; attempt++) {
    try {
      response = await fetch(API + path, {
        method: body ? 'POST' : 'GET',
        headers: { ...(body && { 'Content-Type': 'application/json' }), ...headers },
        body: body && JSON.stringify(body),
      });
    } catch {
      throw new Error('No connection. Please try again.');
    }
    // Catalyst answers 429 before the function runs, so nothing has happened yet and the
    // same request can go again. The random part keeps a crowd from returning together.
    if (response.status !== 429 || attempt === 5) break;
    await new Promise((resolve) => { setTimeout(resolve, attempt * (300 + Math.random() * 500)); });
  }
  const data = await response.json().catch(() => ({ message: 'The server is busy or sent an unexpected answer. Please try again.' }));
  if (!response.ok) throw Object.assign(new Error(data.message), { status: response.status, code: data.error, data });
  return data;
}

// Always the time at the event, with its time zone, because the reader may be somewhere else.
export function when({ starts, ends, timeZone }) {
  const show = (time, options) => new Date(time.utc).toLocaleString(undefined, { timeZone, ...options });
  const sameDay = starts.local.slice(0, 10) === ends.local.slice(0, 10);
  const end = show(ends, sameDay ? { timeStyle: 'short' } : { dateStyle: 'full', timeStyle: 'short' });
  return `${show(starts, { dateStyle: 'full', timeStyle: 'short' })} to ${end} (${timeZone}, UTC${starts.utcOffset})`;
}
