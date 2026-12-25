# Prompt

Paste this into your coding agent, in an empty folder.

```text
Set up this event registration app in my Catalyst by Zoho project:
https://github.com/srinathpasupathi/catalyst-event-tickets

1. Clone the repo. Read AGENTS.md and README.md before you change anything.
2. Check that Node is version 22 or later, then run "npm run setup" and "npm test". Stop if a test fails.
3. Check that the Catalyst CLI is installed and that I am logged in. If not, tell me what to run. Do not ask me for passwords.
4. Show me my Catalyst projects and ask which one to use. Do not pick one yourself. Warn me if the project already has a web client, because this deploy replaces it.
5. Walk me through README step 1 in the console: three tables with every column, Is Unique on the four columns marked there (not on code_hash), and no table permissions for App User. Create these for me only if you have a tool for it, and show me the list first.
6. Copy catalyst-config.example.json to catalyst-config.json and put a random STAFF_KEY of at least 24 characters in it. Do not print the key and do not commit the file. Tell me where to find it.
7. Run "catalyst init" for the project I chose. Keep the catalyst.json from the repo.
8. Show me what you are about to deploy and wait for my yes. Then run "catalyst deploy".
9. Ask me before you run "npm run race" against the deployed address, because it writes a test event and made-up people into my tables. Tell me the result.
10. Give me the address of the staff page, and help me create my first event with the right time zone.
11. Remind me that the page is open to everyone and has no rate limit, that nobody gets an email when they move up from the waiting list, and that I should try the camera on my staff's phones before the day.

Keep the unique columns, the place numbers and the pinned @zcatalyst versions as they are.

Changes I want: (none)
```
