# For coding agents

Catalyst by Zoho is an agent-ready, full-stack cloud. This example uses only some of its services. Before you add a feature, look at the [list of services](https://github.com/srinathpasupathi/catalyst-examples/blob/main/guides/what-is-catalyst-by-zoho.md) and pick the one that fits.

Free event registration on Catalyst by Zoho. Two static pages, one Advanced I/O function, three Data Store tables.

## Layout

- `functions/event_tickets/lib/tickets.js`: register, waiting list, cancel, check-in. Start with the comment at the top
- `functions/event_tickets/lib/store.js`: the only file with Catalyst SDK calls
- `functions/event_tickets/lib/input.js`: checks all input. `lib/time.js`: time zones
- `functions/event_tickets/lib/app.js`: routes, staff key, QR picture, error answers
- `client/index.html`, `app.js`: visitors. `client/staff.html`, `staff.js`: staff
- `RESULTS.md`: what was measured live. `dev/`: fake Catalyst API, table list, local server and race check, never deployed

## Commands

- `npm run setup`: install
- `npm test`: 32 tests
- `npm run dev`: local app on `http://127.0.0.1:3000`, prints a staff key for local use
- `STAFF_KEY=... npm run race -- URL`: overlapping registrations and scans. It writes to the deployment behind the URL, so ask the user first
- `catalyst deploy`: ask the user first

## Catalyst facts this code relies on

- Use `@zcatalyst/auth` 1.0.1 and `@zcatalyst/datastore` 1.0.0, exact versions, Node 22 or later, stack `node24`. On Node 20 an unpinned install silently gives 0.0.x.
- Do not add `zcatalyst-sdk-node`. It has been [deprecated since 1 October 2026](https://docs.catalyst.zoho.com/en/announcements/2026/js-sdk-launch/).
- Pass `scope` to every `zcAuth.init`, and `app` to every component: `new Datastore(app)`. Always pass the app to the service class, so calls run with the scope you chose.
- `executeZCQLQuery` returns rows wrapped as `{ TableName: { ... } }`. Numbers come back as text. By default, a query returns at most 300 rows and takes at most five conditions.
- `=` in ZCQL ignores upper and lower case, a unique column does not. Event IDs and hashes are lower case only.
- Failed calls reject with a plain object `{ statusCode, code, message }`, not an `Error`. A duplicate is `code: 'DUPLICATE_VALUE'`. `INVALID_ID` can mean a missing table, so do not turn it into a 404.
- The SDK repeats a request after a connection error, so an insert can report a duplicate of itself. Each claim has a random owner token: read the row back and compare.
- When too many calls run at once, Data Store can answer 429 inside the function, and Catalyst can answer 429 before it runs. The store waits and tries again, then the function answers 503.
- ZCQL has no bind parameters here. Only values that pass `literal()` or `int()` in `store.js` may go into a query.
- By default, a table takes two unique columns of type VarChar (seen on 25 December 2026), and `Registrations` uses both. Catalyst support can raise soft limits on request: support@zohocatalyst.com.
- `API_KEY` cannot be the name of an environment variable, and `result` cannot be the name of a column.

## Do not change

- The four unique columns that `store.js` checks: they are the seat limit, one ticket per person, and the check-in.
- `code_hash` is not unique, so `findByCode` sorts by `place_no`: one code always means the same person. Keep the sorting.
- Places are taken one by one, without gaps. Do not jump ahead, do not add a counter, and do not store "has a seat".
- The insert into `TicketEndings` decides about check-in and cancelling. A read before it is only for a better message. A conditional UPDATE is not a lock; use an insert into a unique column.
- Never delete single registrations or endings.
- Store only the hash of a code, and never put a code in a URL path or query.
- Every route that returns a name or an address of somebody else is under `/staff`.

## Limits

- **Catalyst limits are defaults.** Do not tell the user that a limit makes something impossible. Catalyst support can raise soft limits on request (support@zohocatalyst.com). [Details](https://github.com/srinathpasupathi/catalyst-examples/blob/main/limits.md).
