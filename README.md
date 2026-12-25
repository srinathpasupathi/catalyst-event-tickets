# Event registration and QR tickets on Catalyst by Zoho

Free event registration on Catalyst by Zoho: a page with a limited number of seats, tickets with a QR code, a waiting list that moves up by itself, and check-in at the door with a phone.

I work on Catalyst at Zoho. This is my own example, not an official Zoho product.

**About Catalyst by Zoho:** it is an [agent-ready, full-stack cloud](https://catalyst.zoho.com/). One project brings front-end hosting, functions, app hosting, databases, file storage, sign-in, jobs, events and AI services. Coding agents can work with it through [agent skills](https://catalyst.zoho.com/catalyst-agent-skills.html), an [MCP server](https://docs.catalyst.zoho.com/en/ai-toolkit/catalyst-mcp-server/overview/) and a [CLI mode without prompts](https://docs.catalyst.zoho.com/en/ai-toolkit/ni-cli/motivation/).

- Never more tickets than seats, also when many people register at the same moment.
- One ticket per email address and event. Pressing Register twice gives the same ticket.
- A ticket is let in once, also when two people scan it at the same moment.
- Staff scan the QR code with the camera if the browser supports it. Typing the code always works.
- Visitors need no account. Names and addresses are only visible with the staff key.

```
visitor (client/index.html)      staff (client/staff.html)
          \                        /  x-staff-key
           v                      v
event_tickets (functions/)       Advanced I/O function, Node 24
           |
           v
Events, Registrations, TicketEndings     Data Store tables
```

## Status

Run live on 25 December 2026 in the Development environment, India data centre, with made-up people:

- 20 people wanted 5 seats at the same moment, 11 rounds: 5 had a seat each time, never more. Also with 40, 60 and 100 people for 10 seats.
- One ticket scanned 10, 20 or 40 times at once, 9 rounds: one person was let in each time.
- Cancel against check-in, 32 times with staggered starts and 20 times over the internet: always exactly one of the two.
- The same person registering 20 times at once, 5 rounds: one ticket.
- The waiting list moved up in order, staff routes refused every wrong key, and events on the days when the clocks change had the right UTC times.

[RESULTS.md](RESULTS.md) has the numbers. Of 20 requests at the same moment, Catalyst refused 4 or 5 with 429 before they reached the function. The pages send such a request again by themselves, up to 4 times, and after that show a message. Pressing Register again is safe.

**Not tested:** scanning with a real camera, so try it on your staff's phones; web client hosting (`client/` was served by a temporary function in the same project, and the staff page was used on a local server with `npm run dev`); real traffic; the Production environment.

Also tested locally with 32 automated tests on Node.js 24. They run the real function and the real `@zcatalyst` packages against a small fake of the Catalyst API (`dev/fake-catalyst.js`), including lost answers and a busy Data Store.

## Quickest way

Give [PROMPT.md](PROMPT.md) to your coding agent.

## Try it without Catalyst

You need Node 22 or later.

```bash
npm run setup
npm test
npm run dev
```

`npm run dev` makes a demo event with 3 seats and prints the addresses of both pages and a staff key. Data is in memory and is gone when you stop it.

## Set it up yourself

### 1. Tables

Create three tables in Data Store. Tick Is Unique when you create the column: it [cannot be changed later](https://docs.catalyst.zoho.com/en/cloud-scale/help/data-store/columns/).

`Events`

| Column | Type | Settings |
|---|---|---|
| `event_id` | VarChar, 40 | **Is Unique**, mandatory |
| `owner_token` | VarChar, 36 | |
| `event_title` | VarChar, 100 | |
| `event_venue` | VarChar, 150 | |
| `time_zone` | VarChar, 60 | IANA name, such as `Europe/Berlin` |
| `starts_ms` | BigInt | UTC, in milliseconds |
| `ends_ms` | BigInt | |
| `seat_count` | Int | |
| `waiting_max` | Int | |

`Registrations`

| Column | Type | Settings |
|---|---|---|
| `seat_key` | VarChar, 50 | **Is Unique**, mandatory. Event and place number |
| `code_hash` | VarChar, 64 | mandatory, not unique |
| `person_key` | VarChar, 80 | **Is Unique**, mandatory |
| `registration_id` | VarChar, 36 | |
| `event_id` | VarChar, 40 | |
| `place_no` | Int | |
| `person_hash` | VarChar, 64 | |
| `turn_no` | Int | 2 after somebody cancelled and came back |
| `person_name` | VarChar, 100 | |
| `person_email` | VarChar, 200 | |
| `registered_ms` | BigInt | |

`TicketEndings`

| Column | Type | Settings |
|---|---|---|
| `registration_id` | VarChar, 36 | **Is Unique**, mandatory |
| `owner_token` | VarChar, 36 | |
| `event_id` | VarChar, 40 | |
| `place_no` | Int | |
| `ending_kind` | VarChar, 20 | `in` or `cancelled` |
| `ended_ms` | BigInt | |

That makes four unique columns in all. By default, a table takes two unique columns of type VarChar (seen in this test project on 25 December 2026), so leave `code_hash` without the tick. Catalyst support can raise soft limits on request: support@zohocatalyst.com.

For all three, open [Scopes & Permissions](https://docs.catalyst.zoho.com/en/cloud-scale/help/data-store/scopes-and-permissions/) and clear every permission for `App User`. A new table can have Select switched on for that role, and names and addresses are in there.

### 2. Staff key

```bash
cp functions/event_tickets/catalyst-config.example.json functions/event_tickets/catalyst-config.json
node -p 'crypto.randomBytes(24).toString("base64url")'
```

Put the random value in `STAFF_KEY` in the new file. Whoever has it can create events, see all names and let people in. It needs at least 24 characters. Git ignores the file.

### 3. Deploy

The project ID is in the [General settings](https://docs.catalyst.zoho.com/en/getting-started/set-up-a-catalyst-project/general-settings/) of your project, and the org ID is part of the [console URL](https://docs.catalyst.zoho.com/en/getting-started/catalyst-organizations/).

```bash
npm install -g zcatalyst-cli
catalyst login
npm run setup
catalyst init --org YOUR_ORG_ID -p YOUR_PROJECT_ID -ni
catalyst deploy
```

`init` may reformat `catalyst.json`. The content must stay the same. The deploy prints the address of the web client, which ends in `/app/index.html`. The staff page is `/app/staff.html` beside it.

A project has one web client, and it keeps its first name. If yours already has one, this deploy replaces those pages. If the deploy then stops with "Cannot have different name than ...", put the name from the message in `client/client-package.json`.

### 4. Create an event

Open `/app/staff.html`, enter the staff key and fill in New event. Starts and ends are clock times at the event, in the time zone you enter. The page then shows the link for visitors: `/app/index.html?event=YOUR-ID`.

### 5. Check it

```bash
STAFF_KEY=YOUR_STAFF_KEY npm run race -- https://YOUR_APP_DOMAIN/server/event_tickets
```

It creates a test event. 20 people want 5 seats at once, one ticket is scanned 10 times at once, and tickets are cancelled and scanned at the same moment. It prints `OK: every limit held` if that is what happened, and `NOT PROVEN` if too many requests were refused with 429 to tell.

## API

All paths start with `/server/event_tickets`.

```bash
API=http://127.0.0.1:3000/server/event_tickets
KEY=only-for-npm-run-dev-1234
CODE=$(node -p '[...crypto.randomBytes(16)].map(b => "0123456789ABCDEFGHJKMNPQRSTVWXYZ"[b % 32]).join("")')

curl -H "x-staff-key: $KEY" -H 'Content-Type: application/json' $API/staff/events \
  -d '{"id":"summer-meetup","title":"Summer meetup","venue":"Town hall","timeZone":"Europe/Berlin","starts":"2027-06-18T19:00","ends":"2027-06-18T22:00","seats":50,"waiting":20}'

curl $API/events/summer-meetup
curl -H 'Content-Type: application/json' $API/events/summer-meetup/register \
  -d "{\"name\":\"Ana Example\",\"email\":\"ana@example.com\",\"code\":\"$CODE\"}"
curl -H 'Content-Type: application/json' $API/ticket -d "{\"code\":\"$CODE\"}"

curl -H "x-staff-key: $KEY" $API/staff/events/summer-meetup/people
curl -H "x-staff-key: $KEY" -H 'Content-Type: application/json' $API/staff/check-in \
  -d "{\"event\":\"summer-meetup\",\"code\":\"$CODE\"}"
```

| Route | Result |
|---|---|
| `GET /events/ID` | title, times, free seats |
| `POST /events/ID/register` | 201 with a ticket or a waiting number, 200 for a repeat with the same code, 409 `full`, `closed` or `already_registered` |
| `POST /ticket` | the ticket, with `status` `seat`, `waiting`, `used` or `cancelled` |
| `POST /ticket/cancel` | the cancelled ticket, or 409 after check-in or after the start |
| `GET /staff/events` | up to 300 events |
| `POST /staff/events` | 201, or 409 `event_exists` |
| `GET /staff/events/ID/people` | everybody, in order |
| `POST /staff/check-in` | 200 `let_in`, or 409 `already_in`, `waiting`, `cancelled` or `other_event`. Takes `code`, or `id` from the list |
| `POST /staff/cancel` | cancels by `id` or `code`, also after the start |

A 503 with `busy`, or a 429, means: send the same request again. With the same code, that is safe.

## How the seats are counted

"Count the tickets, then save one more" lets two people through at once. The public docs and the SDK show no transactions for Data Store. What it does have is unique columns.

- A registration is one row with the next place number of its event: `summer-meetup:1`, `summer-meetup:2` and so on, in a unique column. If two people try the same number, one insert fails, and that person tries the next one. No number is shared or left out, and there is no counter that could go wrong.
- A ticket ends once, by check-in or by cancelling. The ending is a row with the registration in a unique column, so the first one decides, also between a scan and a cancellation.
- Who has a seat is not stored. It follows from the two tables: you have a seat if fewer than `seat_count` people with a lower number are still there. So the first person waiting has a seat in the same moment that somebody cancels, and nobody loses a seat.

What backs this up, and what does not:

- The docs say a unique column will [eliminate duplicate values](https://docs.catalyst.zoho.com/en/cloud-scale/help/data-store/columns/). They do not describe inserts at the same instant.
- Measured on 25 December 2026 in the Development environment: of 20 overlapping inserts for the same ticket, one succeeded in each run, and the others failed with `DUPLICATE_VALUE`. A row with several unique columns was refused as a whole when one of them clashed. These are observations, not guarantees. `npm run race` checks the seat limit and the check-in in your own project.
- When many people register in the same second, each may need several tries, so the last one waits longer: about 1 second with 20 people, 4.5 with 60 and 9 with 100, measured inside one function. This app gives up after 15 seconds or 80 tries of its own choice with 503, and the visitor can try again. By default, Catalyst [stops an Advanced I/O function after 30 seconds](https://docs.catalyst.zoho.com/en/serverless/help/functions/advanced-io/).
- The ticket code is not a unique column. The page makes a new random code for each person, so two people do not share one. If somebody sends one code for two people at the same moment, both get a place, but the code always means the person with the lower number and opens the door once. Staff can let the other one in from the list.

## Time zones

The start is entered as a clock time at the event and stored in UTC. Registration and cancelling close when the event starts there. A time that the clocks skip on that day is refused. A time that happens twice, on the night when the clocks go back, means the first of the two. Pages always show the time at the event, with the name of the time zone.

## Things that can catch you out

- **Nobody is told that they moved up.** This app sends no email. People on the waiting list have to open their link again, and the page tells them so.
- **A lost link cannot be shown again.** Only a hash of the code is stored. At the door, find the person in the list and press Let in. To give them a new link, cancel them in the list and let them register again; they then go to the end of the line.
- **Anyone can test an address.** Registering with an address that has a ticket answers `already_registered`. If it must stay secret who comes, do not use this.
- **Addresses are not checked.** Nobody has to prove that an address is theirs, and the page has no CAPTCHA and no limit per visitor. A script could fill your event. Look at throttling in the [API Gateway](https://docs.catalyst.zoho.com/en/cloud-scale/help/api-gateway/key-concepts/) before you publish the page, and set a sensible waiting list.
- **The camera needs a browser with `BarcodeDetector`.** [Not every browser has it](https://developer.mozilla.org/en-US/docs/Web/API/Barcode_Detection_API#browser_compatibility), so check the phones of your staff before the day. The page says so and offers typing. Letters that look alike are forgiven: O counts as 0, I and L as 1.
- **The door needs a connection.** There is no offline mode. If the answer to a scan is lost, the page says "Not clear, check again". The next scan then shows "Already let in" and how many seconds ago.
- **A copied ticket still works once.** Whoever comes first gets in. The page shows the name, so ask for it.
- **People who do not come keep their seat.** After the start, staff can cancel them in the list, and the next person waiting gets the seat.
- **More seats later:** raise `seat_count` in the console, and the waiting list moves up. Never lower it: people would lose seats they were promised.
- **Never delete single rows** in `Registrations` or `TicketEndings`. The numbers would no longer add up. After the event, delete all rows of that event from all three tables, `Events` first.
- **Cancelling removes the name and the address** from the row. A hash of the address stays, and whoever knows an address can check it against that hash. Catalyst also keeps an access log with network addresses and sets a technical cookie. Say so in your privacy notice.
- **One staff key for everybody.** The page forgets it when it is closed. After the event, deploy with a new one.
- **A deploy replaces the environment variables** with the ones in `catalyst-config.json` (observed on 25 December 2026).
- **Old SDK versions on Node 20.** `@zcatalyst/*` 1.x needs Node 22 or later. On Node 20, `npm install @zcatalyst/auth` without a version quietly installs 0.0.4. The versions here are pinned; keep them pinned.
- **`new Datastore(app)`, always with the app.** Always pass the app to the service class, so calls run with the scope you chose. A test checks it.

## When not to use this

If you need payments, numbered seats in a hall, reminders, badges or several ticket types, use a finished product such as [Zoho Backstage](https://www.zoho.com/backstage/). This example is for free events. It accepts up to 2,000 seats, a limit of its own in `lib/input.js`. Use it when you want a small page you can change, or a pattern for handing out a limited number of something.

## Related examples

- [catalyst-appointment-booking](https://github.com/srinathpasupathi/catalyst-appointment-booking): take bookings without double booking
- [catalyst-expense-approvals](https://github.com/srinathpasupathi/catalyst-expense-approvals): submit, approve and reject expenses with an audit trail
- [catalyst-feedback-board](https://github.com/srinathpasupathi/catalyst-feedback-board): collect ideas and votes from visitors
- [catalyst-helpdesk](https://github.com/srinathpasupathi/catalyst-helpdesk): tickets, replies and internal notes

All examples, sorted by what you want to build: [catalyst-examples](https://github.com/srinathpasupathi/catalyst-examples).

## License

MIT
