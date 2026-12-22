# 0009 – Two operating modes: manual YAML or web-managed, switched only on the server

- Status: accepted; outage handling amended by [0012](0012-unknown-operating-mode.md)
- Date: 2026-12-14
- Amends: [0007](0007-editor-save-endpoint.md)

## Context

With ADR 0007 the editor offered everything at once: open and download files, set up an
access file, log in and save on the server. Operators could not tell how their own
installation is meant to be maintained, and a configuration edited by FTP and one saved
from the editor could silently replace each other. The owner wants two clearly separated
modes, with the interface offering only the actions of the current mode, and switching to
web management possible only for someone with access to the server.

## Decision

- **The mode is a property of the installation, not of the browser:** an installation is
  *web-managed* exactly when `custom_editor.php` exists next to `index.html` (a broken file
  counts as web-managed, so that the editor can say it is broken). Otherwise it is
  *manual*. Without PHP it is always manual.
- **Switching needs server access:** web management starts when the operator uploads the
  access file by FTP; it ends when the file is deleted or renamed (e.g.
  `custom_editor.php.off`), which also ends every running session for writing.
- **Endpoint:** `status` reports `mode: manual|web`. In manual mode only `status` and
  `hash` are accepted; every other known action answers 409 with `reason: manual`, even for
  a session that was logged in before the file was removed. Unknown actions stay 400.
- **Editor, manual mode:** open a file (also by drag and drop), read the deployed YAML,
  start empty, download YAML or ZIP. No server panel. A collapsed section "Auf
  Web-Verwaltung umstellen …" explains the switch and generates the access file; it changes
  nothing until the file is on the server.
- **Editor, web-managed mode:** reload from the server, log in, save, restore backups, log
  out, plus "Als YAML exportieren" as a backup copy. No file opening, no drag and drop, no
  ZIP/YAML download, no setup.
- The header shows the mode ("Manuell (YAML)" / "Web-verwaltet"). Exactly one primary button
  follows the mode: download in manual mode, save in web-managed mode.

## Consequences

- Existing installations without `custom_editor.php` behave as before minus the server
  panel; those with it lose the download buttons in favour of the export link.
- A repaired access file can no longer be generated from inside web-managed mode: the
  operator deletes the broken file (back to manual), generates a new one and uploads it.
- FTP edits of `custom_data.yaml` remain possible in web-managed mode; the version check of
  ADR 0007 still catches them on the next save.
- `scripts/check-php.php` tests the refusals in manual mode and switching by renaming the
  access file; the browser test covers the interface of both modes.

## Alternatives considered

- **A mode switch in the editor or a flag in `custom_data.yaml`** – anyone with the editor
  password (or anyone at all, for the flag) could switch; the owner wants switching tied to
  server access.
- **A separate setup page, or generating the hash only on the command line** – stricter,
  but a hurdle for operators without technical background; the collapsed section keeps the
  manual interface quiet while staying discoverable.
- **No export in web-managed mode** – strictly cleaner, but operators asked for a local copy
  as a safety net; backups on the server alone are not enough for some.
