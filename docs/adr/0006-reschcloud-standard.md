# 0006 – Follow the reschcloud project standard 1.0, with recorded deviations

- Status: accepted
- Date: 2026-12-09

## Context

All reschcloud apps follow one project standard
(<https://github.com/reschcloud/project-template/blob/main/STANDARD.md>): README structure,
`AGENTS.md`, ADRs, EUPL-1.2 with REUSE, release notes per version, update check, shared
design principles. LADEGAMS was written before the standard and is a static app without a
server, so several sections cannot apply unchanged.

## Decision

LADEGAMS follows the standard. These deviations are deliberate:

- **No Docker contract (standard section 3).** There is no `compose.yaml`, `.env.example` or
  `setup.sh`; installation and update are described in ADR 0003.
- **Update check in the browser (standard section 4).** There is no server that could check;
  see ADR 0004.
- **Code and comments stay German.** Identifiers, comments and file headers are German
  throughout the app. Switching only comments to English would mix languages in every file.
  English from now on: `AGENTS.md`, ADRs, workflows, `scripts/`, commit messages. README,
  release notes and the UI stay German (audience).
- **UI German only (standard section 9, DESIGN.md section 8).** The app is used by a
  German-speaking team; a second dictionary would double every text for no user. Recorded in
  the backlog, not planned.
- **Release notes use `## Beim Update beachten`** instead of `## Upgrade notes`; the standard
  accepts both headings and the audience is German.
- **Tags before v2.1.0 are not semver** (`v1`, `v2`, `v2.0.1`). They stay as they are;
  releases from v2.1.0 on are `vX.Y.Z`.

## Consequences

`AGENTS.md` names the standard version. Deviations that could be resolved later are listed
in [docs/backlog.md](../backlog.md); each resolution is its own change, and a changed
decision gets its own ADR.
