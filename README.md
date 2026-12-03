# Midnight Runners Amsterdam — numbers dashboard

Aggregate numbers from Heylo: events and check-ins, monthly attendance, member growth, retention.
**No personal data**: no names, emails, payments or per-member rows. Served with GitHub Pages (noindex), **password-locked**: the published pages are AES-256-GCM encrypted in the build (key from the captains password via PBKDF2, 600k rounds) and decrypted in the browser. The password is never in this repo; nothing readable is published without it.

## Refresh
1. Heylo → Midnight Runners Amsterdam → Configuración → Export: *Lista de miembros*, *Registros de entrada*, *Pagos*.
   Three emails arrive from notifications@heylo.com with a CSV link each.
2. Save them **outside this repo** as `members.csv`, `checkins.csv`, `payments.csv` in one folder.
3. `MR_DASH_PASSWORD=<captains password> node build.mjs <that folder>` → writes `index.html` only if the personal-data check passes
   (allowed data fields only, no email-like strings, no member full name or email from the export).
4. Commit `index.html` and push.

`scripts/template.html` is the page code with empty data. Names are used only in memory, to leave
captains/hosts out of the retention numbers.

## Wrapped (`/wrapped`)
Spotify-Wrapped-style year recap as 9:16 story cards (tap / arrow keys). PNG exports (`wrapped/cards/`, `wrapped/cards-photos/`) stay local, never committed.
- Build: `MR_DASH_PASSWORD=<captains password> node wrapped/build-data.mjs <heylo exports folder> [year]` → locked `wrapped/index.html` (data embedded, encrypted) + local `wrapped/data.json` (gitignored). Aggregates only, personal-data check, groups under 3 suppressed.
- Page code: `wrapped/src.html` (no data).
- Bootcamp songs: `wrapped/songs.json` (most-posted Spotify tracks in the captains' groups, edited by hand).
- Photos: put `intro.jpg captains.jpg runners.jpg top.jpg marathon.jpg family.jpg outro.jpg` in `wrapped/photos/` (gitignored, never committed) and open `wrapped/src.html` locally; they fill the photo slots. Without them the cards are graphic only.
- Export: `MR_DASH_PASSWORD=<captains password> node wrapped/export.mjs` (after build-data) renders every card with headless Edge/Chrome → `wrapped/cards/` (graphics only) + `wrapped/cards-photos/` (with local photos), both local only, and `wrapped/cards.bin` = zip of the graphics-only set, encrypted with the password. The last card has a **Download all cards** button that fetches and decrypts it.
