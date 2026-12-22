# 0012 – Decide the operating mode only on a clear answer of the server

- Status: accepted
- Date: 2026-12-22
- Amends: [0009](0009-two-operating-modes.md)

## Context

The editor asks `editor-api.php` which mode the installation is in (ADR 0009). Every failed
answer was treated as "manual", so that installations without PHP work. During an outage a
web-managed installation therefore looked manual and offered to download files and upload
them by FTP – exactly the mix of both ways that ADR 0009 rules out.

## Decision

- **Manual** if the endpoint says so, or if the answer shows that there is no endpoint: 404,
  405, 501, or a success status without JSON (the PHP source as text, an HTML page)
  (`endpointMissing` in `editor-lib.js`).
- **Web-managed** if the endpoint says so.
- **Unknown** in every other case (no connection, 5xx, 403 …). The editor says "Server
  antwortet nicht" and offers a retry. Neither saving, nor the manual file actions, nor the
  switch section are shown.
- A mode that is known once is kept for as long as the page is open.
- "Als YAML exportieren" is available in the modes web-managed and unknown, also without
  login: it only contains what is in the browser. Nobody loses their work in an outage.

## Consequences

- Elements in `editor.html` can carry `data-mode="unknown"` in addition to `manual` and `web`.
- A server that answers a missing PHP permanently with 403 or 5xx shows "unknown" instead of
  "manual". The message names the status, and removing `editor-api.php` solves it.

## Alternatives considered

- **Keep "manual" as the default** – leads to two diverging configurations in an outage.
- **Remember the last mode in the browser** – wrong after a switch on the server, and unknown
  on a new device.
