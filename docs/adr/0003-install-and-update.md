# 0003 – Install and update by unpacking a release ZIP into the web root

- Status: superseded by [0008](0008-operator-data-outside-the-release.md)
- Date: 2026-12-09

## Context

LADEGAMS is a pure static app: HTML, CSS, JavaScript and a YAML file. It needs no runtime,
no database and no build step, so the Docker contract of the standard (STANDARD.md,
section 3) does not apply. Operators copy the files onto an existing web server – often the
same one that already serves an intranet – and want to update them without losing their
configuration.

## Decision

- **Install:** download `ladegams.zip` from the latest release and unpack it into the web
  root. All paths are relative, so any domain and any subdirectory work; no URL has to be
  entered anywhere.
- **Update:** unpack the new ZIP over the installation. `custom_data.yaml` and
  `custom_images/` are part of the ZIP as examples, so they are backed up before an update
  and restored afterwards; everything else is replaced.
- **Artifact:** the release workflow packs the *contents* of `app/` into
  `dist/ladegams.zip`, attaches it to the GitHub release and publishes the release only
  after the artifact exists.
- **Offline cache:** `app/sw.js` names its cache after `CACHE_VERSION`, which
  `scripts/release.sh` sets to the release version together with `APP_VERSION` in
  `app/version.js`. An installed PWA therefore drops the old cache after an update instead
  of serving the previous files forever.
- **No git on the server.** The web root holds files, not a checkout.
- Steps an operator has to take are listed under `## Beim Update beachten` in the release
  notes, which the release workflow requires.

## Consequences

There is no automatic rollback: before an update, operators keep a copy of the previous
files. Changes to the file layout must work as an in-place replacement – no renaming of
`custom_data.yaml`, no moving of `custom_images/`.

## Alternatives considered

- **Docker image with nginx** – the standard contract would fit, but it forces a container
  runtime onto servers that only need to serve static files.
- **Service worker with `skipWaiting` only** – installed apps would keep old files until
  the cache name changes; see the `CACHE_VERSION` coupling above.
