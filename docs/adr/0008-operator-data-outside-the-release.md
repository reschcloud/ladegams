# 0008 – Keep operator data out of the release; ship the example under its own name

- Status: accepted; fallback rule refined by [0011](0011-consistent-offline-cache.md)
- Date: 2026-12-14
- Supersedes: [0003](0003-install-and-update.md)

## Context

Under ADR 0003 the release ZIP contained `custom_data.yaml` and `custom_images/` as
examples. Every update therefore overwrote the operator's configuration and logos unless
they were backed up and restored by hand. With the editor saving on the server (ADR 0007)
the configuration changes more often and is maintained by people who never touch FTP; a
forgotten backup before `unzip -o` silently replaces the live configuration with the
example. Logos uploaded through the editor would be lost the same way.

## Decision

- **Operator data never ships.** `custom_data.yaml`, `custom_images/`, `custom_editor.php`
  and `custom_backups/` are not in the repository (`.gitignore`) and not in the release
  ZIP; the release workflow fails if `app/` contains any of them. Unpacking a new ZIP over
  an installation leaves them untouched.
- **The example has its own names:** `custom_data.example.yaml` with logos in
  `example_images/`. Both belong to the project and are replaced by every update.
- **Fallback:** `app.js`, `info.js` and the editor load `custom_data.yaml`; only when it
  answers **404** do they load `custom_data.example.yaml`. A server error or a network
  failure is shown as an error, never replaced by the example – that would present
  invented recommendations as the operator's. The endpoint's `load` returns the example
  with version `""` and `example: true`; the first save creates `custom_data.yaml`.
- **Install:** download `ladegams.zip` from the latest release and unpack it into the web
  root. All paths are relative, so any domain and any subdirectory work. The app shows the
  example until the operator saves their own configuration in the editor or copies the
  example to `custom_data.yaml`.
- **Update:** unpack the new ZIP over the installation (`unzip -o`). No backup and restore
  of operator data is needed.
- Unchanged from ADR 0003: the workflow packs the *contents* of `app/` into
  `dist/ladegams.zip` and publishes the release only after the artifact exists;
  `CACHE_VERSION` in `app/sw.js` equals the release version, so an installed PWA drops the
  old cache; no git on the server; operator steps are listed under `## Beim Update beachten`.
- The service worker precaches both `custom_data.yaml` and the example; a missing file does
  not stop the installation of the worker.

## Consequences

- Updates no longer need a manual step for the configuration; the update notes shrink.
- An installation updated from 2.5.x or older keeps its `custom_data.yaml` and
  `custom_images/` (including the former example logos, which are now simply its own files).
- Unpacking an *old* ZIP (2.5.x or earlier) over a newer installation would still overwrite
  the operator's data. Rolling back stays a manual task, as before.
- Example logo paths in the example YAML point to `./example_images/`; the editor stores new
  logos in `custom_images/`. An operator who starts from the example keeps referencing the
  example logos until replacing them – they stay available, because every release ships
  them.
- `scripts/check.js` validates `custom_data.example.yaml`; `scripts/check-php.php` starts
  from an installation without `custom_data.yaml` and tests the first save.

## Alternatives considered

- **Keep shipping `custom_data.yaml` and rely on the update notes** – the current pain; one
  forgotten backup loses the configuration.
- **Update script on the server** (PHP or shell that unpacks and skips operator files) –
  more server-side code for something `unzip` already does once the files are not in the
  ZIP.
- **Move operator data into a subfolder (`data/`)** – cleaner separation, but every existing
  installation would have to move its files by hand, and every logo path in existing
  configurations would change.
- **Fall back to the example on any error** – would show invented data when the operator's
  file is unreachable.
