# BooJoe: setup checklist for Jing

These are the steps only you can do: accounts, passwords and keys. When they're all done, tell Claude "setup is done" and the 3 to 5 hour build runs without stopping to ask you anything.

About 15 minutes in total.

## Already done (checked 2026-12-27, nothing to do)

- ✅ **Node** v23.1.0 is installed.
- ✅ **GitHub CLI** is installed and signed in as **Owlareyou**. The new public repo `boojoe` will be created under that account.
- ✅ **Supabase CLI** v3.8.0: Claude installed it inside this folder with npm, because Homebrew needs a newer Xcode Command Line Tools. You don't need to update Xcode for this project.
- ✅ `.gitignore` already lists `.env`, so your keys can't be committed.

---

## 1. Create a Supabase account (2 min)

1. Open **https://supabase.com/dashboard/sign-up**
2. Click **Continue with GitHub**, then **Authorize supabase** (or sign up with email and confirm the email).
3. If it asks for an organization: name it anything (e.g. `Jing`), type **Personal**, plan **Free**, then click **Create organization**.

## 2. Create the project and its database password (3 min)

1. On the dashboard, click **New project**.
2. Fill in:
   - **Project name:** `boojoe`
   - **Database password:** click **Generate a password**, then **Copy**. **Save it in your password manager now** as "BooJoe Supabase DB". You'll paste it in step 4.
   - **Region:** **Northeast Asia (Tokyo)** (closest to Taiwan). Pick another if your friends are elsewhere.
   - Plan: Free.
3. Click **Create new project** and wait about a minute until it says it's ready.

## 3. Copy the project ref (30 sec)

The project ref is the 20-letter code in the browser address bar:
`https://supabase.com/dashboard/project/`**`abcdefghijklmnopqrst`**

You can also find it under **Project Settings** (gear icon, bottom left) → **General** → **Project ID**. Copy it.

## 4. Make an access token and save everything in `.env` (3 min)

1. Open **https://supabase.com/dashboard/account/tokens**
2. Click **Generate new token**, name it `boojoe-cli`, set the expiry to 30 days or longer (if it asks), then click **Generate token**.
3. **Copy it right away.** Supabase only shows it once. It starts with `sbp_`.
4. In Terminal, run:
   ```bash
   cd "/Users/jing/Claude Projects/BooJoe"
   cp .env.example .env
   open -e .env
   ```
5. TextEdit opens. Paste each value after its `=`, with no spaces or quotes:
   ```
   SUPABASE_ACCESS_TOKEN=sbp_...your token...
   SUPABASE_PROJECT_REF=...the 20-letter ref from step 3...
   SUPABASE_DB_PASSWORD=...the password from step 2...
   ```
   Then save (⌘S) and close TextEdit.
6. Check that it works:
   ```bash
   ./scripts/sb.sh projects list
   ```
   You should see a table with `boojoe` in it. If it says "Unauthorized", copy the token again.

> This token can manage everything in your Supabase account, so it stays only in `.env` on this Mac. The site only ever uses the public **anon** key, which Claude fetches with the CLI. You never have to copy that one.

## 5. Allow the build's commands so they run without asking (3 min)

Your global settings already allow `npx`, `node`, `python3`, `git add/commit/push` and `npm install`. The build also needs the commands below.

1. In Terminal, run:
   ```bash
   mkdir -p "/Users/jing/Claude Projects/BooJoe/.claude"
   open -e "/Users/jing/Claude Projects/BooJoe/.claude/settings.local.json" 2>/dev/null || (touch "/Users/jing/Claude Projects/BooJoe/.claude/settings.local.json" && open -e "/Users/jing/Claude Projects/BooJoe/.claude/settings.local.json")
   ```
2. Paste this in, save (⌘S) and close:
   ```json
   {
     "permissions": {
       "allow": [
         "Bash(./scripts/sb.sh *)",
         "Bash(git init*)",
         "Bash(git remote *)",
         "Bash(git branch *)",
         "Bash(git checkout *)",
         "Bash(git rev-parse *)",
         "Bash(gh repo create boojoe *)",
         "Bash(gh repo view *)",
         "Bash(gh api repos/Owlareyou/boojoe*)",
         "Bash(curl -s https://owlareyou.github.io/boojoe*)",
         "Bash(curl -sI https://owlareyou.github.io/boojoe*)",
         "Bash(lsof -i *)",
         "Bash(kill *)",
         "Bash(mkdir *)",
         "Bash(sleep *)",
         "Bash(git grep *)",
         "Bash(git ls-files*)",
         "Bash(git check-ignore *)",
         "Bash(gh repo edit Owlareyou/boojoe *)",
         "Bash(curl -s http://localhost:*)"
       ]
     }
   }
   ```

What each one is for:

| Command | Why the build needs it |
|---|---|
| `./scripts/sb.sh …` | Runs the Supabase CLI with the keys in `.env`: creates the tables and rules, reads the anon key. The keys never show up in the chat. |
| `git init / remote / branch / checkout / rev-parse` | Sets up the repo and the branch GitHub Pages serves from. |
| `gh repo create boojoe …` | Creates the public `boojoe` repo, and nothing else. |
| `gh repo view`, `gh api repos/Owlareyou/boojoe…` | Turns on GitHub Pages and checks the deploy, for this repo only. |
| `curl … owlareyou.github.io/boojoe` | Checks that the live site responds. |
| `lsof -i`, `kill` | Finds and stops the local test server the build starts. |
| `mkdir` | Makes folders (`supabase/migrations`, `tests`). |
| `sleep` | Waits for GitHub Pages to finish publishing before checking it. |
| `git grep`, `git ls-files`, `git check-ignore` | Privacy scan before every push: confirms `.env` is ignored and no `sbp_` token or password is in any tracked file. |
| `gh repo edit Owlareyou/boojoe …` | Sets the repo's description and website link. |
| `curl -s http://localhost:…` | Quick checks against the local test server. |

Alternative: in Claude Code, type `/permissions`, go to the **Allow** tab, choose **Add a new rule**, and paste each line (for example `Bash(./scripts/sb.sh *)`). Choose **Project settings (local)** when it asks where to save.

## 6. Tell Claude

Reply **"setup is done"**. If you'd change any of the defaults in `PROGRESS.md` → *Decisions* (currency, region and so on), say so in the same message.

---

### Things to know

- **Free tier pause:** Supabase pauses free projects after 7 days with no activity. If that happens, click **Restore** on the dashboard. Data is kept.
- **If you lose the host link** for an event, its code is in the Supabase table editor (`events` → `host_code`).
