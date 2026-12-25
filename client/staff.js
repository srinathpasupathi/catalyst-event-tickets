import { $, api, notice, when } from './common.js';

let key = ''; // Only in memory: closing or reloading the page forgets it.
let stream = null;
const chosen = () => $('event').value;
const staff = (path, body) => api(`/staff${path}`, { body, headers: { 'x-staff-key': key } });
const attempt = (work) => async (event) => {
  event?.preventDefault();
  notice('');
  try { await work(event); } catch (err) { notice(err.message, true); }
};

async function loadEvents(select) {
  const { events } = await staff('/events');
  $('event').replaceChildren(...events.map((e) => new Option(`${e.title} (${e.starts.local.slice(0, 10)})`, e.id)));
  if (select) $('event').value = select;
  for (const id of ['event-box', 'door', 'people-box']) $(id).hidden = !events.length;
  $('new-box').open = !events.length;
  if (events.length) await loadPeople();
}

let latest = 0;
async function loadPeople() {
  const request = ++latest;
  const { event, people } = await staff(`/events/${chosen()}/people`);
  if (request !== latest) return; // Another event was chosen meanwhile.
  const count = (status) => people.filter((p) => p.status === status).length;
  $('summary').textContent = `${when(event)}. ${count('used')} inside, ${count('seat')} still expected, ${event.seats} seats, ${count('waiting')} waiting.`;
  const link = document.createElement('a');
  link.href = `index.html?event=${event.id}`;
  link.textContent = link.href;
  $('visitor-link').replaceChildren('Link for visitors: ', link);
  $('people').replaceChildren(...people.filter((p) => p.status !== 'cancelled').map(showPerson));
}

function showPerson(person) {
  const row = document.createElement('li');
  const text = document.createElement('div');
  const name = document.createElement('strong');
  name.textContent = person.name;
  const state = { seat: 'has a seat', waiting: 'waiting', used: `inside since ${person.letIn?.local.slice(11)}` }[person.status];
  text.append(name, document.createElement('br'), `${person.email}, ${state}`);
  row.append(text);
  const button = (label, work) => {
    const b = Object.assign(document.createElement('button'), { type: 'button', className: 'plain', textContent: label });
    b.setAttribute('aria-label', `${label}: ${person.name}`);
    b.onclick = work;
    row.append(b);
  };
  if (person.status === 'seat') button('Let in', () => confirm(`Let ${person.name} in?`) && checkIn({ id: person.id }));
  if (person.status !== 'used') {
    button('Cancel', attempt(async () => {
      if (!confirm(`Cancel the registration of ${person.name}? This cannot be undone.`)) return;
      await staff('/cancel', { event: chosen(), id: person.id });
      await loadPeople();
    }));
  }
  return row;
}

function showAnswer(isGood, title, text) {
  $('answer').hidden = false;
  $('answer').className = isGood ? 'good' : 'bad';
  $('answer-title').textContent = title;
  $('answer-text').textContent = text;
}

async function checkIn(who) {
  showAnswer(false, 'Checking...', '');
  $('answer').className = '';
  try {
    const { name } = await staff('/check-in', { event: chosen(), ...who });
    showAnswer(true, 'Come in', name);
  } catch (err) {
    // No answer from the function is not a "no": it may have let the person in already.
    const isClear = err.status && err.status < 500 && err.status !== 429;
    const seconds = err.data?.secondsAgo;
    showAnswer(false, isClear ? 'Stop' : 'Not clear, check again',
      `${err.message}${err.data?.name ? `, ${err.data.name}` : ''}${seconds < 60 ? `, ${seconds} s ago` : ''}`);
  }
  await loadPeople().catch(() => {});
}

// The camera needs the BarcodeDetector of the browser. Not every browser has it, and
// typing the code always works.
async function canScan() {
  if (!('BarcodeDetector' in window) || !navigator.mediaDevices?.getUserMedia) return false;
  return (await BarcodeDetector.getSupportedFormats().catch(() => [])).includes('qr_code');
}

function stopCamera() {
  stream?.getTracks().forEach((track) => track.stop());
  stream = null;
  $('video').hidden = true;
  $('camera').textContent = 'Scan with the camera';
}

async function scan() {
  if (stream) return stopCamera();
  const mine = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } });
  stream = mine;
  const video = $('video');
  video.srcObject = mine;
  video.hidden = false;
  $('camera').textContent = 'Stop the camera';
  await video.play();
  const detector = new BarcodeDetector({ formats: ['qr_code'] });
  let last = '';
  let missing = 0;
  while (stream === mine) {
    const [found] = await detector.detect(video).catch(() => []);
    missing = found ? 0 : missing + 1;
    if (missing > 8) last = ''; // The ticket is gone for about two seconds, so the next look at it counts.
    if (found && found.rawValue !== last && stream === mine) {
      last = found.rawValue;
      await checkIn({ code: found.rawValue.slice(0, 40) });
    }
    await new Promise((resolve) => { setTimeout(resolve, 250); });
  }
}

$('login').onsubmit = attempt(async () => {
  key = $('login').elements.key.value.trim();
  await loadEvents();
  $('login').hidden = true;
  $('desk').hidden = false;
  const camera = await canScan();
  $('camera').hidden = !camera;
  $('no-camera').hidden = camera;
});
$('event').onchange = attempt(async () => { $('answer').hidden = true; await loadPeople(); });
$('refresh').onclick = attempt(loadPeople);
$('camera').onclick = attempt(() => scan().catch((err) => {
  stopCamera();
  throw new Error(err.name === 'NotAllowedError' ? 'The camera is not allowed. Type the code instead.' : 'The camera did not start. Type the code instead.');
}));
$('check').onsubmit = attempt(async () => {
  const { code } = $('check').elements;
  await checkIn({ code: code.value });
  code.value = '';
  code.focus();
});
$('new').onsubmit = attempt(async () => {
  const event = Object.fromEntries(new FormData($('new')));
  await staff('/events', { ...event, seats: Number(event.seats), waiting: Number(event.waiting) });
  $('new').reset();
  await loadEvents(event.id);
  notice('The event is created. The link for visitors is above the list.');
});
$('new').elements.timeZone.defaultValue = Intl.DateTimeFormat().resolvedOptions().timeZone;
$('zones').append(...(Intl.supportedValuesOf?.('timeZone') || []).map((zone) => new Option(zone)));
