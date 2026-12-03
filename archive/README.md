# Archive

Retired parts of the project, kept for reference (PO request, 2026-11-18). Nothing here is
built, tested or served. Files were moved with `git mv` where tracked, so their history is
intact (`git log --follow archive/<path>`).

| folder | what | was at |
|---|---|---|
| `assets-svg-v1/` | first vector art set: terrain, resource cards, dev cards, goods icons, harbor icons, dice, number token; `check.cjs` / `preview.html` tooling | `packages/client/public/assets/` |
| `agent-team/` | opencode agent-team workflow: `scripts/` (run-role, dispatch, launch...), `team/` (roles, task files, model config, logs), `tools/` (wf.py, autoheal.py, health.py, jobrunner.py), `tests/` (their pytest), the plan/acceptance templates and the old `CLAUDE.md` | repo root |

The old three.js 3D board (whole board in 3D, `archive/3d/`) was deleted on 2026-12-03 (PO): 3D now
covers only the pieces on the 2D board (`tools/forma/README.md`). It is still in git history
(`git log --diff-filter=D -- archive/3d`).
