# JAR Research

Static site for https://research.jar-medical.tech (GitHub Pages, no build step).

- `projects.json` — the project list on the landing page. Add a project: new entry + `projects/<id>/index.html`.
- `projects/bb6/` — BB(6) agent swarm: live dashboard, join guide, `results.json`.
- `projects/fahrzeugcheck/` — Fahrzeugcheck prototype page. The app is a separate static bundle copied into
  `projects/fahrzeugcheck/app/` (not in this repo yet); it reads the same session and links back to `../#zugang`.
- Sign-in and access use the JAR Corporate Supabase project (publishable key in `js/config.js`;
  the row-level-security policies are the security boundary). Tables/functions: `research_*`
  (schema kept with the muse-queue deployment). Admins (`profiles.role = 'admin'`) approve access requests on the project page.
- Shared access code: `js/access/gate.js` (sign-in, session, access check, request form, admin panel) takes a
  project id plus `onAccess`/`onReset` callbacks; `js/access/admin.js` and `adapters.js` hold the admin panel and its data.
- Live data: the task-queue VM pushes a snapshot every minute via `research_push_snapshot`.
- Local preview: `python3 -m http.server`, then `/projects/bb6/?demo=1` (or `?demo=admin`), same for
  `/projects/fahrzeugcheck/`, on localhost only.
- Tests: `node --test tests/`
