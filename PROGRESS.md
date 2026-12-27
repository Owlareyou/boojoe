# BooJoe (不揪): progress

Phone-first gathering page. One link per event: an invite before the end time, then a money view after it. Static site on GitHub Pages (repo `Owlareyou/boojoe`, public) + Supabase (ref `xbjffmsynrfpuaiqluzw`, region eu-west-1).
Full brief: https://claude.ai/artifact/BDw8jjRUVE6W4hqLeJbWs6

## Settle before the run
- [x] SETUP.md steps 1–5 done (2026-12-27); token verified, project linked
- [x] Rehearsed every command type; all ran without prompts except the two below
- [x] Jing added the two live-Supabase allow rules; test deploy of `upload-receipt` (placeholder) succeeded with no prompt, 2026-12-27
- [x] Design questions answered (below)
- Legacy API keys: Jing chose to leave them on (2026-12-27).

### Allow rules to add (in `.claude/settings.local.json`)
- `Bash(./scripts/sb.sh db push --remote --yes)`: applies the database migrations
- `Bash(./scripts/sb.sh functions deploy upload-receipt --use-api --no-verify-jwt --remote=xbjffmsynrfpuaiqluzw --yes)`: deploys the receipt-photo upload function

### Design answers (Jing, 2026-12-27)
1. **Maybes are in the split** by default, like "I'm in"; the host can untick no-shows.
2. **The headcount counts Maybes** ("22 / 20" = I'm in + Maybe).
3. **After the deadline, guests can't change their answer**; only the host can edit the list.
4. **The host who created an event is an attendee** ("New event" asks their name and signs them up, so they're in the split and absorb the rounding leftover). Jing acting through the master link on someone else's event is **not** added as an attendee.

## Decisions
- **Who can add participants** (Jing, 2026-12-28): a setting on create/edit; default "anyone with the link", or "only the host". Anyone allowed can add a name (any status) at any time, also after the deadline and the end. Added names aren't tied to a phone; the friend claims theirs with "Is this you?". Guests' own answers still lock at the deadline (design answer 3).
From the brief (2026-12-27):
- **RSVP:** I'm in / Maybe / Can't make it. Names are unique per event. Typing a taken name asks "Is this you?": Yes claims it on this phone, No asks for another name (e.g. Amy L).
- **Headcount:** soft limit, default 20, host can change it; never blocks sign-ups.
- **Deadline:** off and hidden by default; when the host turns it on, sign-ups close at that time.
- **Split:** everyone "I'm in" or "Maybe" by default; the host can untick a no-show. Each expense also has a "not in on this one" checkbox per person. Shares round to whole NT$; the host absorbs the leftover.
- **Spending:** the host types one row per payer (who, amount, what for), with optional receipt photos (Supabase Storage, tap-to-zoom). Photos are shrunk on the phone to ~1600px JPEG before upload. Uploads go through the `upload-receipt` function, which checks the host code. The data keeps `logged_by`, so anyone can log later.
- **Settle-up:** fewest transfers, "A pays B NT$X". "Not paid yet" does nothing; "Paid" crosses the line off; Undo on crossed lines. Anyone with the link can tap.
- **Home hub:** all events as cards (date, name, "8 going"), upcoming on top, past ones folded below with "3 unpaid". Public to anyone with the site link.
- **Creating:** anyone can create from "New event" and gets that event's host link (`#host=<code>`; the part after `#` isn't sent to servers).
- **Master host link (Jing):** edit or delete any event, show any event's host link, fix a wrong name claim. Only a SHA-256 hash of its code goes in the repo. The link itself is saved to `MASTER-LINK.txt` (git-ignored) for Jing to move into a password manager.
- **Changes:** a changed date or time shows an "Updated" tag, with the new value in a different color (old value struck through) until the event ends.
- **Cancelled:** the event stays up with a "Cancelled" tag.
- **Calendar:** a small, discreet "Add to calendar" link: a downloaded .ics file, plus a Google Calendar link.
- **Look:** minimal; a chunky English "BooJoe" wordmark (web font, no big logo); warm autumn colors (rust, mustard, deep orange); a small line-drawn character with a cheeky note on empty states.
- **Chinese:** Taiwan wording only (資訊, 軟體, 影片…). Every string gets re-checked for mainland-only terms at the end.
- **Language:** Traditional Chinese default; the 中/EN toggle is remembered on the phone.
- **Currency:** NT$, whole dollars.
- **Times:** shown in the phone's time zone, stored as UTC.
- **Keys:** the site uses the publishable key (`./scripts/sb.sh publishable-key`), never the legacy anon/service_role JWTs.
- **No frameworks:** plain HTML, CSS and JS; supabase-js from a pinned CDN; no build step.

## Installs this run uses
All already installed and tested on 2026-12-27; nothing new is needed:
- Supabase CLI 3.8.0 (npm, in this folder); deploys functions server-side with `--use-api`, so no Docker
- Playwright 1.60 + its Chromium (downloaded 2026-12-27)
- @supabase/supabase-js (npm, for node tests)
- Web font and supabase-js load from CDNs at page load (no install)

## Plan
1. Migration: tables (events, attendees, expenses, expense_optouts, receipts, paid_marks), the receipts storage bucket, row-level rules, host and master functions; then `db push --remote --yes`
2. `upload-receipt` function, then deploy
3. Split and settle-up math module + node unit tests (rounding, opt-outs, fewest transfers)
4. Pages: home hub, new event, invite + RSVP + name claim, host edit, money view + Paid/Undo, auto-flip, calendar link
5. Look: wordmark, autumn palette, line-drawn character
6. zh-Hant (Taiwan) / EN strings + toggle; wording review
7. Playwright at 390px against the real project: guest flows, host flows, a guest attempting host writes is refused, master link
8. Repo, privacy scan, GitHub Pages deploy, live check
9. README with the project story; MASTER-LINK.txt handed to Jing

All done 2026-12-27.

## Done
- 2026-12-27: Checked the Mac. Node, git and gh are present, and gh is signed in. Supabase CLI installed in this folder (brew failed: old Xcode CLT). Wrote SETUP.md, .gitignore, .env.example and scripts/sb.sh.
- 2026-12-27: Rehearsal: Supabase linked, git on `main`, folders made, Playwright + Chromium launched at 390px, supabase-js installed, gh/curl/sleep/git checks ran without prompts. `db push --remote --dry-run` works. sb.sh refuses `api-keys` and has a safe `publishable-key` command.
- 2026-12-27: Found that Supabase CLI 3 needs `--remote` (it defaults to local) and `--yes` for any live change in agent runs; auto mode blocks `--yes` without an allow rule.

- 2026-12-27 (run): All 9 plan steps done. Live at https://owlareyou.github.io/boojoe/ (repo Owlareyou/boojoe, Pages from `main` /docs).
  - DB: 3 migrations (schema + rules + functions; table read grants for the API roles; service_role grants for the function). New Supabase projects grant nothing to API roles by default, hence the two grant migrations.
  - `upload-receipt` handles upload / delete / sweep (removes photos of deleted expenses and events); photos cached 5 min.
  - Tests: 12 math unit tests, 9 live DB-rule tests, 22-step Playwright e2e at 390px: all pass locally and against the live site.
  - Taiwan-wording check: every zh string read, plus a search for ~40 mainland-only terms: none.
  - MASTER-LINK.txt written (git-ignored) for Jing.
- Rule from Jing: never `rm`; move old files to `archive/` (git-ignored). `tests/look.mjs` moved there.

- 2026-12-28: Jing (voice call, via another session): creating an event gets a "who can add participants" setting, default anyone with the link; host can change it. Adding works after the deadline and after the end, so late or forgotten friends can join the split. Built locally only (migration `20261228090000_who_adds.sql`, page changes, tests); NOT applied to the live DB and NOT pushed.

## Blocked
- who-can-add change: waiting for Jing's OK to apply the migration to the live database, run the tests, and push to the live site.

## For Jing
- Move the link in `MASTER-LINK.txt` into your password manager, then move the file to `archive/` (or delete it yourself).
- Try it on your phone: make a real event and send yourself the share link.
