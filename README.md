# BooJoe 不揪

**One link per gathering.** Before the event it's an invite; after the end time the same page turns into the money view: who paid what, the split, and who pays whom.

Live: https://owlareyou.github.io/boojoe/

## The story

不揪 (*bù jiū*) is what Taiwanese friends say when they find out about a hangout too late: "you didn't invite me?" My friends don't have a group chat, so every gathering meant messaging people one by one, then chasing down who paid for the meat and who owes whom.

BooJoe replaces all of that with one link:

1. Make an event (no account): name, date, time, place, rough cost.
2. Send the link. Friends type their name once and tap **我要去 / 再看看 / 不能去** (I'm in / Maybe / Can't make it). Everyone sees the list.
3. When the event ends, the page flips by itself to the money view. The host logs one row per payer, with receipt photos if they like. BooJoe splits it evenly (with "not in on this one" per item), rounds to whole NT$, and shows the fewest transfers: "Amy 付給 阿杰 NT$275". Anyone can tap **付了** (Paid) to cross a line off.

The ghost on the empty pages is Joe. He's cheeky.

## How it works

- **Site:** plain HTML, CSS and JavaScript in [`docs/`](docs/), served by GitHub Pages. No framework, no build step. supabase-js and the Fredoka wordmark font load from pinned CDNs.
- **Data:** [Supabase](https://supabase.com) (Postgres + Storage + one Edge Function).
- **No logins.** The page uses the public *publishable* key. The database only lets that key **read** the public tables; every write goes through a checked database function:
  - guests' answers are tied to a random token on their phone ("Is this you?" claims a name on a new phone);
  - editing an event and logging spending need the event's secret **host code**, which travels in the link after `#` (browsers don't send that part to servers) and lives in a table the public key can't read;
  - a **master code** (only its SHA-256 hash is in the repo) can edit or delete any event, show a lost host link, and reset a wrong name claim.
- **Receipt photos** are shrunk on the phone to ~1600px JPEG and uploaded through the `upload-receipt` Edge Function, which checks the host code. Deleted expenses and events take their photos with them.
- **Times** are stored in UTC and shown in the phone's time zone. **Language:** Traditional Chinese (Taiwan wording) by default, English toggle remembered per phone.

```
docs/              the site (GitHub Pages serves this folder)
  index.html       shell
  app.js           pages: hub, new event, invite + RSVP, host tools, money view
  split.js         split + fewest-transfers math (shared with the tests)
  i18n.js          zh-Hant (Taiwan) / English strings
  style.css, ghost.js, config.js (public URL + publishable key)
supabase/
  migrations/      tables, row-level rules, functions, storage bucket
  functions/upload-receipt/
tests/
  split.test.mjs   unit tests for the math
  db.test.mjs      live rule tests: guests can't do host things, etc.
  e2e.mjs          Playwright at 390px against the real project
scripts/
  sb.sh            runs the Supabase CLI with keys from .env (never printed)
  privacy-scan.sh  checks no secret is in a tracked file; run before pushing
```

## Running it yourself

Needs Node 20+ and Python 3 (for the local server).

```bash
npm install
npm run serve            # http://127.0.0.1:8765/
npm test                 # math + live database rules
npm run e2e              # browser test at phone size (needs the server running)
```

The tests that touch the live project need `MASTER-LINK.txt` (git-ignored) to clean up after themselves.

To use your own Supabase project: copy `.env.example` to `.env` and fill it in, link the project, then:

```bash
./scripts/sb.sh db push --remote --yes
./scripts/sb.sh functions deploy upload-receipt --use-api --no-verify-jwt --remote=<project-ref> --yes
./scripts/sb.sh publishable-key      # put this and your project URL in docs/config.js
```

Replace the master-code hash in the first migration with the SHA-256 of your own code.

## Good to know

- The site is public: anyone with the site link can see every event on the home page.
- Supabase's free tier pauses a project after a week without visits; **Restore** on the dashboard brings it back with the data intact.
- Lost a host link? The master link can show it again. It's also in the Supabase table editor: `event_hosts`.
