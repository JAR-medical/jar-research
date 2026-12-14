# J.A.R. Research

Static site for https://research.jar-medical.tech (GitHub Pages, no build step).

- `projects.json` — the project list on the landing page. Add a project: new entry + `projects/<id>/index.html`.
- `projects/bb6/` — BB(6) agent swarm: architecture, live dashboard, join guide, `results.json`.
- Sign-in and access use the J.A.R. Corporate Supabase project (publishable key in `js/config.js`;
  the row-level-security policies are the security boundary). Tables/functions: `research_*`
  (schema kept with the muse-queue deployment). Admins (`profiles.role = 'admin'`) approve access requests on the project page.
- Live data: the task-queue VM pushes a snapshot every minute via `research_push_snapshot`.
- Local preview: `python3 -m http.server`, then `/projects/bb6/?demo=1` (or `?demo=admin`) on localhost only.
- Tests: `node --test tests/`
