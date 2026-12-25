'use strict';
// The use cases. `store` is what lib/store.js returns.
//
// Two rules carry everything:
// 1. A registration takes the next place number of its event: 1, 2, 3 ... The number is
//    in a unique column, so nobody shares one, and none is ever left out or used again.
// 2. A ticket ends once: "in" or "cancelled". The ending is a row with the registration
//    in a unique column, so the first one to insert it decides.
// Who has a seat follows from that and is stored nowhere: a person has a seat if fewer
// than `seats` people with a lower number are still there. When somebody cancels, the
// first one waiting has a seat at once, and nobody ever loses one.
const crypto = require('crypto');
const { AppError, isDuplicate } = require('./errors');
const { parseText, parseEventId, parseEvent, parseEmail, parseCode, parseId, sha256 } = require('./input');
const { describe } = require('./time');

const MAX_TRIES = 80;
const GIVE_UP_AFTER = 15 * 1000;

const busy = () => new AppError(503, 'busy', 'Many people are registering right now. Please try again.');

function createTickets({ store, now = Date.now, log = console }) {
  async function findEvent(id) {
    const event = await store.findEvent(parseEventId(id));
    if (!event) throw new AppError(404, 'unknown_event', 'There is no such event');
    return event;
  }

  const showEvent = (e) => ({
    id: e.eventId, title: e.title, venue: e.venue, timeZone: e.timeZone,
    starts: describe(e.startsAt, e.timeZone), ends: describe(e.endsAt, e.timeZone), seats: e.seats, waitingPlaces: e.waiting,
  });

  async function publicEvent(id) {
    const event = await findEvent(id);
    const last = await store.lastPlace(event.eventId);
    const there = last - await store.countCancelledBefore(event.eventId, last + 1);
    return {
      ...showEvent(event),
      seatsFree: Math.max(0, event.seats - there),
      waitingFree: Math.max(0, event.waiting - Math.max(0, there - event.seats)),
      open: event.startsAt > now(),
    };
  }

  async function createEvent(body) {
    const event = { ...parseEvent(body, now()), owner: crypto.randomUUID() };
    await store.assertUniqueColumns();
    try {
      await store.insertEvent(event);
    } catch (err) {
      if (!isDuplicate(err)) throw err;
      // The SDK sends an insert again after a connection error, so the duplicate can be our own row.
      const existing = await store.findEvent(event.eventId);
      if (!existing) throw err;
      if (existing.owner !== event.owner) throw new AppError(409, 'event_exists', 'There is already an event with this ID');
    }
    return showEvent(event);
  }

  /** What the holder of a code may see. */
  async function showTicket(registration, event, ending) {
    const ahead = registration.place - 1 - await store.countCancelledBefore(event.eventId, registration.place);
    const status = ending ? { in: 'used', cancelled: 'cancelled' }[ending.kind] : ahead < event.seats ? 'seat' : 'waiting';
    return {
      status,
      ...(status === 'waiting' && { waitingNumber: ahead - event.seats + 1 }),
      ...(status !== 'cancelled' && { name: registration.name }),
      canCancel: !ending && event.startsAt > now(),
      event: showEvent(event),
    };
  }

  async function register(eventId, body) {
    const event = await findEvent(eventId);
    const name = parseText(body.name, 'name', 100);
    const email = parseEmail(body.email);
    const wanted = {
      // Also the owner token of the place this request takes.
      registrationId: crypto.randomUUID(),
      eventId: event.eventId,
      codeHash: parseCode(body.code).hash,
      personHash: sha256(`${event.eventId}|${email}`),
      turn: 1,
      name,
      email,
      registeredAt: now(),
    };

    // A repeat of a registration that worked gets the same ticket, whatever the time is now.
    const earlier = await store.findByCode(wanted.codeHash);
    if (earlier) return repeated(earlier, wanted, event);
    if (event.startsAt <= now()) throw new AppError(409, 'closed', 'Registration has closed');
    const before = await store.findLatestByPerson(wanted.personHash);
    if (before) {
      const ending = await store.findEnding(before.registrationId);
      if (!ending || ending.kind !== 'cancelled') throw alreadyRegistered();
      // Coming back after cancelling: a new number at the end of the line.
      wanted.turn = before.turn + 1;
    }
    await store.assertUniqueColumns();
    return takePlace(wanted, event);
  }

  async function takePlace(wanted, event) {
    let place = await store.lastPlace(event.eventId) + 1;
    // Can only grow while we work, so at worst somebody is told "full" a moment too long.
    const cancelled = await store.countCancelledBefore(event.eventId, place);
    for (let attempt = 1; attempt <= MAX_TRIES && now() - wanted.registeredAt < GIVE_UP_AFTER; attempt++) {
      if (place - 1 - cancelled >= event.seats + event.waiting) throw new AppError(409, 'full', 'This event is full');
      const mine = { ...wanted, place };
      try {
        await store.insertRegistration(mine);
        return { created: true, ticket: await showTicket(mine, event) };
      } catch (err) {
        if (!isDuplicate(err)) throw err;
        const there = await store.findByPlace(event.eventId, place);
        // The SDK repeats an insert after a connection error, so this can be our own row.
        if (there && there.registrationId === wanted.registrationId) return { created: true, ticket: await showTicket(mine, event) };
        if (there) {
          // Go one up, never further: a number that is left out would confuse the count.
          place = there.place + 1;
          continue;
        }
        // The place is free, so the person is the duplicate. With the same code it is a repeat.
        const same = await store.findByCode(wanted.codeHash);
        if (same) return repeated(same, wanted, event);
        const person = await store.findLatestByPerson(wanted.personHash);
        if (person && person.turn >= wanted.turn) throw alreadyRegistered();
        throw err;
      }
    }
    throw busy();
  }

  // The code is stored as a hash, so the ticket cannot be shown to somebody who only knows the address.
  const alreadyRegistered = () => new AppError(409, 'already_registered',
    'This email address is already registered. Open the ticket link you saved, or ask the organiser.');

  async function repeated(existing, wanted, event) {
    const ending = await store.findEnding(existing.registrationId);
    if (existing.personHash !== wanted.personHash || (ending && ending.kind === 'cancelled')) {
      throw new AppError(409, 'code_used', 'This code was already used. Create a new one.');
    }
    return { created: false, ticket: await showTicket(existing, event, ending) };
  }

  async function byCode(code) {
    const registration = await store.findByCode(parseCode(code).hash);
    if (!registration) throw new AppError(404, 'unknown_ticket', 'There is no ticket with this code');
    return registration;
  }

  async function ticket({ code }) {
    const registration = await byCode(code);
    const ending = await store.findEnding(registration.registrationId);
    return showTicket(registration, await findEvent(registration.eventId), ending);
  }

  // The first ending wins, whoever asks for it and however close together.
  async function end(registration, kind) {
    const wanted = { registrationId: registration.registrationId, eventId: registration.eventId, place: registration.place, kind, at: now(), owner: crypto.randomUUID() };
    await store.assertUniqueColumns();
    try {
      await store.insertEnding(wanted);
      return { won: true, ending: wanted };
    } catch (err) {
      if (!isDuplicate(err)) throw err;
      const ending = await store.findEnding(registration.registrationId);
      if (!ending) throw err;
      return { won: ending.owner === wanted.owner, ending };
    }
  }

  async function cancelRegistration(registration, event) {
    const { ending } = await end(registration, 'cancelled');
    if (ending.kind !== 'cancelled') throw new AppError(409, 'already_in', 'This ticket was already used at the door');
    // The seat is free from here on. If this fails, only the name stays in the table.
    await store.forgetPerson(registration.rowId).catch((err) => log.error(`could not remove a name: ${err.statusCode || ''} ${err.code || ''}`));
    return showTicket(registration, event, ending);
  }

  async function cancel({ code }) {
    const registration = await byCode(code);
    const event = await findEvent(registration.eventId);
    if (event.startsAt <= now()) throw new AppError(409, 'closed', 'The event has started, so this can no longer be cancelled here');
    return cancelRegistration(registration, event);
  }

  async function staffFind(body) {
    const event = await findEvent(body.event);
    const registration = body.id === undefined ? await byCode(body.code) : await store.findById(parseId(body.id));
    if (!registration) throw new AppError(404, 'unknown_ticket', 'There is no such registration');
    if (registration.eventId !== event.eventId) throw new AppError(409, 'other_event', 'This ticket is for another event');
    return { event, registration };
  }

  /** Lets one person in. Needs the staff key, so the answer may contain the name. */
  async function checkIn(body) {
    const { event, registration } = await staffFind(body);
    const shown = await showTicket(registration, event, await store.findEnding(registration.registrationId));
    if (shown.status === 'waiting') {
      throw new AppError(409, 'waiting', `Still on the waiting list, number ${shown.waitingNumber}`, { name: registration.name });
    }
    // Do not decide on `shown`: two scans can both get here. Only the insert counts.
    const { won, ending } = await end(registration, 'in');
    if (won) return { status: 'let_in', name: registration.name };
    if (ending.kind === 'cancelled') throw new AppError(409, 'cancelled', 'This registration was cancelled');
    const at = describe(ending.at, event.timeZone);
    throw new AppError(409, 'already_in', `Already let in at ${at.local.slice(11)} on ${at.local.slice(0, 10)}`,
      { name: registration.name, at, secondsAgo: Math.max(0, Math.round((now() - ending.at) / 1000)) });
  }

  async function staffCancel(body) {
    const { event, registration } = await staffFind(body);
    await cancelRegistration(registration, event);
    return { status: 'cancelled' };
  }

  async function people(id) {
    const event = await findEvent(id);
    const { registrations, endings } = await store.listPeople(event.eventId);
    const endingOf = new Map(endings.map((e) => [e.registrationId, e]));
    let ahead = 0;
    const list = registrations.map((r) => {
      const ending = endingOf.get(r.registrationId);
      if (ending && ending.kind === 'cancelled') return { id: r.registrationId, place: r.place, status: 'cancelled' };
      const status = ending ? 'used' : ahead < event.seats ? 'seat' : 'waiting';
      ahead += 1;
      return {
        id: r.registrationId, place: r.place, status, name: r.name, email: r.email, ...(ending && { letIn: describe(ending.at, event.timeZone) }),
      };
    });
    return { event: showEvent(event), people: list };
  }

  const events = async () => ({ events: (await store.listEvents()).map(showEvent) });

  return { publicEvent, createEvent, register, ticket, cancel, checkIn, staffCancel, people, events };
}

module.exports = { createTickets };
