# Deploying Capno

Capno is a standard Next.js 14 app. Any Node 18+ host works; no database is
required. The recommended institutional stack is **Vercel + Supabase**:
Vercel serves the app over HTTPS (required for the PWA), Supabase adds
cross-device realtime sync, faculty accounts, and institution-wide storage
for scenarios and session debriefs. Every cloud feature is optional — with
no env vars the app is a fully working offline simulator.

## Option 1 — Vercel (recommended)

1. Push this repository to GitHub. CI (`.github/workflows/ci.yml`) runs
   lint, typecheck, tests, and the production build on every push and PR;
   Vercel's preview deploys pair with it naturally.
2. In Vercel: **New Project** → import the repo. Framework preset: Next.js
   (auto-detected). No build settings needed.
3. Add environment variables (all optional):

   | Variable | Purpose |
   | --- | --- |
   | `NEXT_PUBLIC_SUPABASE_URL` | Supabase project URL — enables cross-device sync, sign-in, cloud storage |
   | `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Supabase anon key (safe client-side; RLS enforces access) |
   | `NEXT_PUBLIC_FACULTY_PIN` | Advisory faculty PIN for installations without accounts |
   | `NEXT_PUBLIC_ACCOUNT_PORTAL_URL` | Optional. Origin of a hosted account portal you operate; the app then links to `<origin>/start` ("Get started") and `<origin>/invites` ("Invite faculty", "Manage team"), and a tab of the studio that the portal opened shows "Program home" in its side menu, back to `<origin>/`. Unset = no such links |
   | `NEXT_PUBLIC_PASSWORD_RESET_URL` | Optional. Full URL of your password-reset page; shows "Forgot password?" on the Account page. Unset = no link |

4. Deploy, then assign your production domain (e.g.
   `capno.your-school.edu`) under Project → Domains. The service worker and
   manifest are served automatically; the app is installable immediately.

## Option 2 — Self-hosted Node (lab server / VM)

```bash
git clone <repo> && cd capno
npm ci
npm run build
npm start            # serves on :3000
```

Put it behind HTTPS (Caddy/nginx + certbot). **HTTPS is required** for
service workers and PWA installation on anything other than `localhost`.

```
# Caddyfile example
capno.your-school.edu {
    reverse_proxy localhost:3000
}
```

A `systemd` unit or `pm2 start npm -- start` keeps it running.

## Option 3 — Single lab machine (fully offline)

For a sim lab with no network at all:

```bash
npm ci && npm run build
npm start
# open http://localhost:3000 in the browser on that machine
```

Open the faculty controller in one window and the student display in a
second window dragged to the projector. Realtime sync uses BroadcastChannel
and needs no network. Bundled scenarios, the editor, and debrief archives
all work offline (localStorage).

## Supabase setup (cross-device sync + institutional persistence)

1. Create a project at supabase.com.
2. SQL editor → paste and run `db/schema.sql` (roles, scenarios, sessions,
   RLS policies). If the project already ran an older Capno schema, run the
   files in `db/migrations/` that it is missing, in order
   (`0002_production_layer.sql` → `0003_session_code.sql` →
   `0004_scenario_review.sql` → `0005_scenario_ids_taken.sql` →
   `0006_session_replay.sql`; each is
   idempotent). App builds that include scenario approval need `0004` —
   without it the scenario pull and pinned session pushes fail against the
   old schema (see the migration header). `0005` is optional: it lets the
   run-sheet import pick a case ID nobody else uses, and the app works
   without it. `0006` is optional too: it stores the inputs of a session
   run by a case's rules, so the session can be replayed from the
   institution archive; without it such a session is saved without them.
3. Authentication → Providers → make sure **Email** is enabled. Capno uses
   email/password sign-in (magic links behave badly in installed PWAs and on
   shared lab machines).
4. Project Settings → API: copy the URL and anon key into `.env.local` /
   your host's env vars:
   ```
   NEXT_PUBLIC_SUPABASE_URL=https://xxxx.supabase.co
   NEXT_PUBLIC_SUPABASE_ANON_KEY=eyJ...
   ```
5. Redeploy. Faculty controller and student displays on **different
   devices** now sync through Supabase Realtime broadcast using the session
   code. The anon key is safe to expose client-side because RLS is enabled
   on all tables. The same condition lets a learner station (`/station`)
   run on a separate device; without Supabase it works in another window
   of the controller's browser. A solo run (`/solo/…`) sends nothing over
   the network either way.

### Faculty accounts

New accounts default to the `student` role, and RLS prevents
self-promotion. To onboard faculty:

1. Create the user with a password (Auth → Users → Add user → **Create
   new user**, not "Send invitation"), or let them sign up.
2. Promote them in the SQL editor:
   ```sql
   update public.profiles set role = 'faculty' where id = '<user-uuid>';
   ```
   (`admin` additionally sees all sessions and manages profiles.)
3. They sign in at `/account`. Faculty/admin accounts bypass the PIN gate,
   and their scenario saves and session debriefs sync to the institution
   archive automatically.

**Links that sign in by themselves are not accepted.** Supabase's dashboard
invites and magic links (and the redirect after an emailed confirmation)
append a ready-made session to the URL (`#access_token=…`). The app ignores
it and removes it from the address bar: otherwise any link could silently
replace whoever is signed in — on a shared lab machine, with someone else's
account, and their queued saves would sync there. Opening such a link shows
"Sign-in links are not accepted here"; the person then signs in with their
email and password. The one exception is the single-use hand-off link an
account portal you operate can send people to (`/account#token_hash=…`,
documented in `src/lib/cloud/authLink.ts`): it is bound to a named email
and asks before signing in unless it came from the configured portal.

### Approval and versions

Every cloud scenario head carries a review `status` — `draft`, `review`, or
`published` — and every "Save version" appends an immutable row to
`scenario_versions`. Saves from the editor never change the status. **Approve
& publish** (editor → History) pins the saved head to its version row and
sets `status = 'published'`; `is_published` (which the RLS policies read) is
derived from that by the `scenarios_review_guard` trigger, so do not write it
directly. Editing a published scenario and saving returns it to `draft` —
the approved version row itself is never modified, and sessions already run
against it keep pointing at it (`sessions.scenario_version_id`). Offline
runs, and runs of scenarios not yet synced, record no pin.

Who may approve is decided in the database by
`public.can_publish_scenario(org uuid)`: in this schema any faculty or admin
account (SQL-editor and service-role callers are trusted). Installations
with organizations can replace that function body with
`create or replace function` — the signature is the contract the trigger
relies on. A refusal reaches the editor as "Your account can't approve
scenarios in this organization".

A `student`-role account can sign in but cannot push to cloud storage —
the app says so explicitly and keeps everything on the device.

### What syncs where

| Data | Transport | Persistence | Requires |
| --- | --- | --- | --- |
| Live vitals (controller → student displays) | Realtime broadcast, ephemeral | none | env vars only |
| Custom scenarios + version history | `scenarios` / `scenario_versions` tables | durable, shared across faculty | signed-in faculty |
| Session debriefs | `sessions` table (institution archive) | durable, per-faculty + admins | signed-in faculty |
| Everything above, always | — | localStorage on the device | nothing |

localStorage is always the local source of truth; cloud pushes queue in an
offline outbox and drain when connectivity and sign-in are available.
Each upload goes only under the account that made it: on a shared device it
waits until that account signs in there again.
Where the database also has programs (an `org_members` table and an `org_id`
on `sessions`, which `db/schema.sql` does not make), the first upload of a
session names the one it was started for, or is not made. Without them nothing
changes.
One that fails is tried again by itself while a page is open: after half a
minute, then less often, up to every ten minutes.
Faculty can additionally export/import scenarios and session archives as
JSON files from the library and debrief pages.

## Security headers

Every response carries a small set of browser security headers, built in
`src/lib/securityHeaders.mjs` and applied in `next.config.mjs`:

| Header | What it does |
| --- | --- |
| `Content-Security-Policy` | Scripts, styles, fonts and workers load from this origin only; no plugins; the pages cannot be framed by another site; forms post back here only. |
| `X-Frame-Options: DENY` | The same framing rule for older browsers. |
| `X-Content-Type-Options: nosniff` | The browser trusts the declared file type. |
| `Referrer-Policy: strict-origin-when-cross-origin` | Other sites learn which site a link came from, never which page. |
| `Permissions-Policy` | Camera, microphone, location, payment and USB are off. Fullscreen and the screen wake lock still work. |

The policy does not block inline scripts (Next.js needs them, and a
per-request nonce is incompatible with pages cached for offline use), and it
does not restrict which `https:` hosts the app may send requests to (faculty
can set their own AI endpoint, and you bring your own Supabase project). A
Supabase or AI gateway URL on plain `http://` is read from its environment
variable and allowed by name.

`CSP_MODE` (a build-time environment variable) is the switch if the policy
ever blocks something you need:

- unset or `enforce` — the policy is enforced (default)
- `report-only` — the browser logs what it would have blocked and blocks nothing
- `off` — no policy header, for a deployment whose reverse proxy sets its own

Strict-Transport-Security is left to the host (Vercel sends it); add it at
your reverse proxy when self-hosting over HTTPS.

## Installing as a PWA

- **iPad (Safari):** open the deployed URL → Share → **Add to Home Screen**.
  Launches full-screen in landscape; ideal for the student monitor at the
  head of bed or the faculty iPad controller.
- **Windows/Mac/ChromeOS (Chrome/Edge):** the install icon appears in the
  address bar.
- After the first visit, previously opened views (student display,
  controller, library) load offline. Scenario data is inside the app bundle,
  so a cached app is a fully working simulator.

## Upgrades

The service worker is versioned (`capno-v4` in `public/sw.js`). Deploying a
new build refreshes hashed assets automatically; pages update on the next
online navigation (network-first strategy). Bump the `VERSION` constant when
you need to force-expire old caches.

## Health checklist after deploy

- [ ] `https://…/manifest.webmanifest` returns JSON
- [ ] DevTools → Application → Service Workers shows `sw.js` activated
- [ ] Faculty run page shows the session code; a second device/window joins with it
- [ ] Lighthouse PWA audit passes (installable, offline)
- [ ] CI is green on the deployed commit
- [ ] The browser console shows no "Content Security Policy" messages on
      the faculty run page and the student display
- [ ] (With Supabase) `/account` sign-in works on the deployed URL; a saved
      scenario appears in `scenarios`; an ended session appears in `sessions`
