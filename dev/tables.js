'use strict';
// The tables from the README. By default, a table takes two unique columns of type VarChar.
const TABLES = {
  Events: {
    event_id: { unique: true, max: 40 }, owner_token: { max: 36 }, event_title: { max: 100 }, event_venue: { max: 150 }, time_zone: { max: 60 },
    starts_ms: { number: true }, ends_ms: { number: true }, seat_count: { number: true }, waiting_max: { number: true },
  },
  Registrations: {
    seat_key: { unique: true, max: 50 }, code_hash: { max: 64 }, person_key: { unique: true, max: 80 }, registration_id: { max: 36 },
    event_id: { max: 40 }, place_no: { number: true }, person_hash: { max: 64 }, turn_no: { number: true },
    person_name: { max: 100 }, person_email: { max: 200 }, registered_ms: { number: true },
  },
  TicketEndings: {
    registration_id: { unique: true, max: 36 }, owner_token: { max: 36 }, event_id: { max: 40 }, place_no: { number: true },
    ending_kind: { max: 20 }, ended_ms: { number: true },
  },
};
module.exports = { TABLES };
