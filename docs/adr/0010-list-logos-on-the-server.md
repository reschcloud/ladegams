# 0010 – List the logos on the server to reuse them in the editor

- Status: accepted
- Date: 2026-12-15
- Amends: [0007](0007-editor-save-endpoint.md)

## Context

A charge point operator and a mobility service provider often share a logo (e.g. the same
company runs stations and issues a card). The editor can already offer every logo the
configuration references ("Vorhandenes …"), but in web-managed mode it shows no file names
or paths (ADR 0009 and the editor's plain view). A logo that is on the server but no longer
referenced – removed from an entry, left from an older configuration, or placed by FTP –
cannot be chosen. Uploading it again does not overwrite anything (the endpoint never does)
but stores a second copy as `<name>-2.<ext>`.

ADR 0007 keeps `editor-api.php` small because it is the attack surface of an installation;
every new action needs a reason.

## Decision

- `editor-api.php` gets one read-only action `logos`. It needs a login (no HTTPS
  requirement, like `backups`, because it changes nothing) and is refused in manual mode
  like every action but `status` and `hash`.
- It answers `{ ok: true, logos: [names] }`: the names of regular files in `custom_images/`
  that match `LOGO_NAME` – so never `.htaccess`, never a name with two dots, never a
  directory or a symbolic link – sorted naturally, at most `MAX_IMAGE_FILES`. No sizes, no
  dates, no paths outside the folder.
- The editor loads the list after login and after every save and adds the files to the
  "Vorhandenes …" dialog, marked "nicht verwendet" when no entry references them. The
  reference written to the YAML is `./custom_images/<name>`, as for uploads.

## Consequences

- Shared logos are uploaded once; unused logos on the server become reachable again
  without showing paths.
- The endpoint now reveals the logo names to a logged-in maintainer. The logos are served
  publicly anyway, so the names are not secret; the list only spares guessing.
- `scripts/check-php.php` covers the action: refused without login, after logout and in
  manual mode; lists only valid names of regular files.

## Alternatives considered

- **Only logos the configuration references** (no endpoint change) – misses exactly the
  files that are on the server but unused, which is the case that leads to duplicates.
- **Detect identical content on upload in the browser** (download the same-named file and
  compare) – helps only when the names match, and fails for SVGs that the server rebuilds
  differently from the browser.
- **Let the endpoint deduplicate uploads by content hash** – changes the write path of the
  attack surface and still needs the user to have the file at hand.
