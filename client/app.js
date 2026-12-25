import { $, api, notice, when } from './common.js';

const form = $('form');
const eventId = new URLSearchParams(location.search).get('event');
let draft = null; // The registration being sent, kept so that a repeat uses the same code.

// 16 characters of Crockford base32: 80 random bits. 256 is a multiple of 32, so every
// character is equally likely.
function newCode() {
  const letters = [...crypto.getRandomValues(new Uint8Array(16))].map((b) => '0123456789ABCDEFGHJKMNPQRSTVWXYZ'[b % 32]);
  return letters.join('').replace(/(.{4})(?=.)/g, '$1-');
}

function showEvent(event) {
  $('title').textContent = event.title;
  document.title = event.title;
  $('details').textContent = `${when(event)}, ${event.venue}`;
}

function showTicket(ticket, code) {
  showEvent(ticket.event);
  form.hidden = true;
  $('ticket').hidden = false;
  const [title, text] = {
    seat: ['Your ticket', `For ${ticket.name}. Show this code at the door, on the screen or printed.`],
    waiting: [`You are number ${ticket.waitingNumber} on the waiting list`, 'When somebody cancels, the list moves up. Nobody sends you a message, so open your link again to see your ticket.'],
    used: ['You are checked in', 'This ticket was used at the door.'],
    cancelled: ['Your registration is cancelled', 'Your place is free for somebody else.'],
  }[ticket.status];
  $('ticket-title').textContent = title;
  $('ticket-text').textContent = text;
  $('qr-box').hidden = ticket.status !== 'seat';
  if (ticket.qrSvg) $('qr').src = `data:image/svg+xml,${encodeURIComponent(ticket.qrSvg)}`;
  $('code').textContent = ticket.code || '';
  $('link-box').hidden = !['seat', 'waiting'].includes(ticket.status);
  // The part after # is not sent to the server, so the code stays out of its logs.
  const link = `${location.origin}${location.pathname}?event=${ticket.event.id}#ticket=${code}`;
  $('link').href = link;
  $('link').textContent = link;
  $('copy').onclick = () => navigator.clipboard.writeText(link).then(() => notice('Link copied.'), () => notice('Please copy the link by hand.', true));
  $('cancel').hidden = !ticket.canCancel;
  $('cancel').onclick = async () => {
    if (!confirm('Cancel your registration? Your place goes to the next person.')) return;
    $('cancel').disabled = true;
    try {
      showTicket(await api('/ticket/cancel', { body: { code } }), code);
      notice('');
    } catch (err) {
      notice(err.message, true);
    } finally {
      $('cancel').disabled = false;
    }
  };
}

async function showForm() {
  const event = await api(`/events/${encodeURIComponent(eventId)}`);
  showEvent(event);
  const full = !event.seatsFree && !event.waitingFree;
  $('seats').textContent = event.seatsFree ? `${event.seatsFree} of ${event.seats} seats are free.`
    : full ? 'This event is full.' : 'All seats are taken. You can join the waiting list.';
  $('submit').textContent = event.seatsFree ? 'Register' : 'Join the waiting list';
  form.hidden = !event.open || full;
  if (!event.open) notice('Registration has closed.');
  else if (full) notice('This event is full.');
}

form.addEventListener('submit', async (submitted) => {
  submitted.preventDefault();
  const { name, email } = Object.fromEntries(new FormData(form));
  // Same details again means the last try got no clear answer. Reusing the code makes
  // the server return that ticket instead of refusing the address.
  const wanted = JSON.stringify([name, email]);
  if (!draft || draft.wanted !== wanted) draft = { wanted, code: newCode() };
  $('submit').disabled = true;
  notice('');
  try {
    const ticket = await api(`/events/${encodeURIComponent(eventId)}/register`, { body: { name, email, code: draft.code } });
    history.replaceState(null, '', `#ticket=${draft.code}`); // Reloading the page now shows the ticket.
    showTicket(ticket, draft.code);
    draft = null;
  } catch (err) {
    notice(err.message, true);
    if (['full', 'closed', 'code_used'].includes(err.code)) draft = null;
    if (err.code === 'full') await showForm().catch(() => {});
  } finally {
    $('submit').disabled = false;
  }
});

async function start() {
  const code = new URLSearchParams(location.hash.slice(1)).get('ticket');
  if (code) return showTicket(await api('/ticket', { body: { code } }), code);
  if (!eventId) return notice('This address needs the event, for example index.html?event=summer-meetup', true);
  return showForm();
}

addEventListener('hashchange', () => location.reload());
start().catch((err) => notice(err.message, true));
