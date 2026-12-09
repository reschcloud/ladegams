# 0004 – Check for new releases in the browser and show them in the info footer

- Status: accepted
- Date: 2026-12-09

## Context

LADEGAMS is deployed on servers the author does not control and has no server-side code that
could ask GitHub for new releases. Installations that are never updated keep old bugs and
miss fixes. At the same time the app must keep working offline and must not send anything
that identifies an installation.

## Decision

The app follows STANDARD.md, section 4, in its browser variant
(`app/update-check.js`, derived from `snippets/update-check/`):

- At most one request per 24 hours to
  `https://api.github.com/repos/reschcloud/ladegams/releases/latest`, timeout 5 s, result
  kept in `localStorage`. Offline or on error it stays silent.
- It sends nothing except the standard headers and no referrer, no cookies
  (`credentials: "omit"`, `referrerPolicy: "no-referrer"`).
- The installed version is always visible in the info footer. A newer release adds a dot
  there and the hint "Version X.Y.Z ist verfügbar" with a link to the release page and the
  update step. The hint can be dismissed per version.
- Off switch: the checkbox "Nach Updates suchen" in the info footer; the setting lives in
  `localStorage`.
- Development builds (version not `X.Y.Z`) never check. Nothing is installed automatically.

## Consequences

The release workflow must publish the release only after the artifact exists, otherwise the
hint links to an empty release. The check is the only request the app makes to a third
party; if a Content-Security-Policy is ever added, it needs
`connect-src https://api.github.com`.

## Alternatives considered

- **Server-side check** – there is no server-side code.
- **No check** – operators never notice security fixes.
- **Checking on every page load** – unnecessary requests and a privacy cost without benefit.
