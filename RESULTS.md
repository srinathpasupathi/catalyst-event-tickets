# Test results

What happened when this app ran on a live Catalyst project, with made-up events and people.

I work on Catalyst at Zoho. This is my own example, not an official Zoho product.

## Setup

| | |
|---|---|
| Test date | 25 December 2026 |
| Catalyst environment | Development, shared with other tests |
| Data centre | India (`.in`) |
| Function | Advanced I/O, stack `node24` |
| Tables | Columns as in the README. All permissions of `App User` were cleared with an API call and read back as empty |

These are observations from one morning, not guarantees.

## npm run race

```bash
STAFF_KEY=YOUR_STAFF_KEY npm run race -- https://YOUR_APP_DOMAIN/server/event_tickets
```

One of five runs, all with the result `OK`:

```text
20 people, 5 seats: 15 answered at once, 5 busy and sent again, 5 have a seat, 20 on the list
one ticket scanned 10 times: 1 let in, 9 already in, 0 other
cancel against check-in, 4 times: 4 clear, 0 both happened
OK: every limit held
```

"Busy" means a 429 from Catalyst or a 503 from the function, and the request is sent again. That was 4 in one run and 5 in the others. A run took 6 to 9 seconds. In a separate round of 20 requests at once, Catalyst refused 5 with 429, and the other 15 were answered after 0.2 to 1.0 seconds.

## Overlapping calls inside one function

A temporary function called the same code with `Promise.all`, so that no request was refused on the way in. It is not part of this repo.

| Test | Rounds | Result | Slowest call |
|---|---|---|---|
| 20 people, 5 seats, waiting list | 4 | 5 seats, 15 waiting, places 1 to 20 without a gap | 0.9 s |
| 20 people, 5 seats, no waiting list | 2 | 5 seats, 15 told `full` | 0.3 s |
| 40 people, 10 seats | 1 | 10 seats, 30 waiting | 2.4 s |
| 60 people, 10 seats | 1 | 10 seats, 50 waiting | 4.5 s |
| 100 people, 10 seats, 50 waiting places | 1 | 10 seats, 50 waiting, 38 told `full`, 2 refused with 429 by Data Store | 9.0 s |
| One person 20 times, 20 codes | 2 | 1 ticket, 19 `already_registered` | 0.2 s |
| One person 20 times, one code | 3 | 1 ticket, all 20 calls answered with it | 0.3 s |
| One code for two people at once, then 4 scans | 10 | Both got a place. The code let in one person, and the other 3 scans named the same one | |
| One ticket scanned 20 times | 3 | 1 let in, 19 `already_in` | 0.1 s |
| One ticket scanned 40 times | 1 | 1 let in, 39 `already_in` | 0.3 s |
| 5 people cancel while 10 register, 5 seats | 3 | Seats went to places 6 to 10, 10 waiting | |

Cancel and check-in of one ticket, the cancellation starting 0 to 75 ms after the scan, 32 rounds: the cancellation mostly came first up to about 30 ms, and the check-in after that. Never both and never neither. The next person waiting had a seat exactly when the cancellation came first.

## Unique columns and queries

| Test | Result |
|---|---|
| Three unique VarChar columns in one new table | Refused: "Reached max number of columns of Unique varchar type". Two were accepted, and two VarChar with one BigInt as well. This is what the test project does by default. Catalyst support can raise soft limits on request: support@zohocatalyst.com |
| A row that clashes in one of three unique columns (two VarChar, one BigInt), 4 tries for each column, 2 runs | Every insert failed with 409 `DUPLICATE_VALUE`, and a count found no extra row |
| 21 overlapping inserts, 7 for each of the three columns, 2 runs | 3 saved, one for each column |
| `COUNT(ROWID)` with three conditions, cancelled places 2, 4 and 10, counted below 1, 2, 3, 5, 10 and 13 | 0, 0, 1, 2, 2, 3 |
| `ORDER BY` on an Int column with `LIMIT 1`, 12 rows | 12, so it sorts by number and not as text |

## Waiting list

Two seats, five people. `POST /ticket` for each person after each step:

```text
at first                    seat       seat       waiting 1  waiting 2  waiting 3
the first one cancels       cancelled  seat       seat       waiting 1  waiting 2
the fourth one cancels      cancelled  seat       seat       cancelled  waiting 1
the second one cancels      cancelled  cancelled  seat       cancelled  seat
```

The first person then came back with the same address and a new code, and was number 1 on the waiting list, behind the others.

## Days when the clocks change

| Clock time and zone | Result |
|---|---|
| 2027-03-28 01:30 to 03:30, Europe/Berlin | 00:30 to 01:30 UTC, one hour |
| 2027-03-28 02:30, Europe/Berlin | Refused, the clocks skip it |
| 2027-10-31 02:30, Europe/Berlin | 00:30 UTC, the first of the two |
| 2027-10-31 03:30, Europe/Berlin | 02:30 UTC |
| 2027-03-14 02:30, America/New_York | Refused, the clocks skip it |
| 2027-03-28 02:30, Asia/Kolkata | 21:00 UTC on the day before |

## Access and hostile input

- All staff routes answered 401 without a key, with a wrong key, with a ticket code as the key, and with the right key with one character missing or added. So did a staff route that does not exist.
- Names, titles and places with HTML, a script tag, quotes, SQL and a spreadsheet formula came back unchanged as JSON. The ones with HTML and a script tag were also opened on the pages and shown as plain text. The app has no file export.
- Broken JSON, another content type, a body of 9,000 characters, wrong codes, a wrong address and a wrong event ID were refused with 400, 413 or 415.
- The table held only the SHA-256 hash of each code. After a cancellation, name and address were `-`.
- The last 100 lines of the function's application log held no code, no name, no address and no staff key.

## Pages and QR code

Registration, ticket and staff check-in were opened at 1280 and 375 pixels width, light and dark, some in the test project (served by a temporary function) and some on a local server. The staff page was opened on the local server only.

The picture on the ticket page was read by the `BarcodeDetector` of the browser, which is not part of the library that draws it. It gave the ticket code. The local tests read it with a third library, `jsQR`.

## Not tested

- Scanning with a real camera
- Deploying `client/` to web client hosting
- A connection that breaks during a write (local tests only)
- An event with more than 300 people (local tests only)
- The Production environment, other data centres and real traffic
