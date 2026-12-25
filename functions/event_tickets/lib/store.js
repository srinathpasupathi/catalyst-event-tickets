'use strict';
// The only file that talks to Catalyst.
const { zcAuth } = require('@zcatalyst/auth');
const { Datastore } = require('@zcatalyst/datastore');
const { isBusy } = require('./errors');

const EVENTS = 'Events';
const REGISTRATIONS = 'Registrations';
const ENDINGS = 'TicketEndings';
// Every one of these needs "Is Unique". The seat limit and the check-in rest on them.
const UNIQUE_COLUMNS = [
  [EVENTS, 'event_id'],
  [REGISTRATIONS, 'seat_key'], [REGISTRATIONS, 'person_key'],
  [ENDINGS, 'registration_id'],
];
const PAGE = 300; // The most rows that one ZCQL query returns by default.
let uniqueColumnsChecked = false;

// Data Store refuses calls with 429 when many run at once. Nothing was done then, so
// wait a moment and ask again. The random part keeps a crowd from returning together.
async function patiently(work) {
  for (let attempt = 1; ; attempt++) {
    try {
      return await work();
    } catch (err) {
      if (!isBusy(err) || attempt === 5) throw err;
      await new Promise((resolve) => { setTimeout(resolve, attempt * (50 + Math.random() * 150)); });
    }
  }
}

async function getStore(req) {
  // Admin scope: visitors have no account and the tables are closed to everyone else.
  // That makes this function the only guard, see app.js for who may see what.
  const app = await zcAuth.init(req, { scope: 'admin' });
  // Always pass the app to the service class, so calls run with the scope you chose.
  const datastore = new Datastore(app);

  const query = async (table, zcql) => (await patiently(() => datastore.executeZCQLQuery(zcql))).map((row) => row[table]);
  const insert = (table, row) => patiently(() => datastore.table(table).insertRow(row));
  const registration = async (where) => {
    const [row] = await query(REGISTRATIONS, `SELECT * FROM ${REGISTRATIONS} WHERE ${where} LIMIT 1`);
    return row && toRegistration(row);
  };

  return {
    async assertUniqueColumns() {
      if (uniqueColumnsChecked) return;
      for (const table of new Set(UNIQUE_COLUMNS.map(([name]) => name))) {
        const columns = await patiently(() => datastore.table(table).getAllColumns());
        for (const [, name] of UNIQUE_COLUMNS.filter(([t]) => t === table)) {
          const column = columns.find((c) => c.column_name === name);
          if (!column || String(column.is_unique) !== 'true') throw new Error(`${table}.${name} must exist and have "Is Unique" ticked`);
        }
      }
      uniqueColumnsChecked = true;
    },

    insertEvent: (e) => insert(EVENTS, {
      event_id: e.eventId, owner_token: e.owner, event_title: e.title, event_venue: e.venue, time_zone: e.timeZone,
      starts_ms: e.startsAt, ends_ms: e.endsAt, seat_count: e.seats, waiting_max: e.waiting,
    }),
    async findEvent(eventId) {
      const [row] = await query(EVENTS, `SELECT * FROM ${EVENTS} WHERE event_id = ${literal(eventId)} LIMIT 1`);
      return row && toEvent(row);
    },
    listEvents: async () => (await query(EVENTS, `SELECT * FROM ${EVENTS} ORDER BY starts_ms DESC LIMIT ${PAGE}`)).map(toEvent),

    insertRegistration: (r) => insert(REGISTRATIONS, {
      seat_key: seatKey(r.eventId, r.place), code_hash: r.codeHash, person_key: `${r.personHash}.${r.turn}`,
      registration_id: r.registrationId, event_id: r.eventId, place_no: r.place, person_hash: r.personHash, turn_no: r.turn,
      person_name: r.name, person_email: r.email, registered_ms: r.registeredAt,
    }),
    findByPlace: (eventId, place) => registration(`seat_key = ${literal(seatKey(eventId, place))}`),
    // The code is not a unique column: by default, a table takes two of type VarChar. If one code was
    // sent for two people at once, it always means the first of them, so it opens the door once.
    findByCode: (hash) => registration(`code_hash = ${literal(hash)} ORDER BY place_no ASC`),
    findById: (id) => registration(`registration_id = ${literal(id)}`),
    findLatestByPerson: (hash) => registration(`person_hash = ${literal(hash)} ORDER BY turn_no DESC`),
    async lastPlace(eventId) {
      const last = await registration(`event_id = ${literal(eventId)} ORDER BY place_no DESC`);
      return last ? last.place : 0;
    },
    // Not needed any more once somebody has cancelled.
    forgetPerson: (rowId) => patiently(() => datastore.table(REGISTRATIONS).updateRow({ ROWID: rowId, person_name: '-', person_email: '-' })),

    insertEnding: (e) => insert(ENDINGS, {
      registration_id: e.registrationId, owner_token: e.owner, event_id: e.eventId, place_no: e.place, ending_kind: e.kind, ended_ms: e.at,
    }),
    async findEnding(registrationId) {
      const [row] = await query(ENDINGS, `SELECT * FROM ${ENDINGS} WHERE registration_id = ${literal(registrationId)} LIMIT 1`);
      return row && toEnding(row);
    },
    async countCancelledBefore(eventId, place) {
      const [row] = await query(ENDINGS, `SELECT COUNT(ROWID) FROM ${ENDINGS} WHERE event_id = ${literal(eventId)}`
        + ` AND ending_kind = 'cancelled' AND place_no < ${int(place)}`);
      return row ? Number(row['COUNT(ROWID)']) : 0;
    },

    // Everybody of one event, in the order of their places.
    async listPeople(eventId) {
      const all = async (table, convert) => {
        const found = [];
        for (let after = 0; ;) {
          const rows = (await query(table, `SELECT * FROM ${table} WHERE event_id = ${literal(eventId)} AND place_no > ${int(after)}`
            + ` ORDER BY place_no ASC LIMIT ${PAGE}`)).map(convert);
          found.push(...rows);
          if (rows.length < PAGE) return found;
          after = rows.at(-1).place;
        }
      };
      // Endings first. Somebody who cancels in between is then shown as still there, not as unknown.
      const endings = await all(ENDINGS, toEnding);
      return { endings, registrations: await all(REGISTRATIONS, toRegistration) };
    },
  };
}

const seatKey = (eventId, place) => `${eventId}:${int(place)}`;

// ZCQL has no bind parameters. Only IDs, hashes and numbers are ever put into a query,
// so refuse everything else instead of trying to escape it.
function literal(value) {
  if (typeof value !== 'string' || !/^[a-z0-9:.-]{1,100}$/.test(value)) throw new Error('Unsafe text for a ZCQL query');
  return `'${value}'`;
}
function int(value) {
  if (!Number.isSafeInteger(value) || value < 0) throw new Error('Unsafe number for a ZCQL query');
  return String(value);
}

// Data Store returns numbers as text, so convert them here.
const toEvent = (r) => ({
  eventId: r.event_id, owner: r.owner_token, title: r.event_title, venue: r.event_venue, timeZone: r.time_zone,
  startsAt: Number(r.starts_ms), endsAt: Number(r.ends_ms), seats: Number(r.seat_count), waiting: Number(r.waiting_max),
});
const toRegistration = (r) => ({
  rowId: String(r.ROWID), registrationId: r.registration_id, eventId: r.event_id, place: Number(r.place_no), codeHash: r.code_hash,
  personHash: r.person_hash, turn: Number(r.turn_no), name: r.person_name, email: r.person_email, registeredAt: Number(r.registered_ms),
});
const toEnding = (r) => ({
  registrationId: r.registration_id, owner: r.owner_token, place: Number(r.place_no), kind: r.ending_kind, at: Number(r.ended_ms),
});

module.exports = { getStore };
