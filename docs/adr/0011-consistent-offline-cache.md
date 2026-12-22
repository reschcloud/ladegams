# 0011 – Keep the offline cache consistent per version, with a time limit for the network

- Status: accepted
- Date: 2026-12-22
- Amends: [0008](0008-operator-data-outside-the-release.md)

## Context

The app is used at charging stations, often with poor reception. The service worker had gaps
exactly there:

- A precache with missing files still counted as installed, and the previous cache was
  deleted. Updates are copied by FTP, so a half-copied state is normal for a few minutes.
- Pages were fetched from the network first, scripts from the cache first. After an update
  new HTML ran with old JavaScript until the next reload.
- With "one bar" of reception a request hangs instead of failing. The app waited for the
  network although a stored copy existed.
- An update removed the stored configuration and logos.
- The fallback to the example (ADR 0008: only on 404) did not work offline, and any HTML page
  answered with status 200 (login page of a proxy, maintenance page) was taken for a missing
  configuration.

## Decision

- **All or nothing:** `CORE_URLS` in `app/sw.js` are required. If one of them fails, the
  installation is aborted and the previous version with its cache stays in use. `EXTRA_URLS`
  (images, fonts, configuration) are optional.
- **Versioned addresses:** the pages load their own scripts and styles as `file.js?v=X.Y.Z`,
  the service worker stores the same addresses. `scripts/release.sh` sets the version in
  `version.js`, `sw.js` and the three pages; `scripts/check.js` fails when they differ.
- **Time limit:** for pages and the YAML the network has 3 seconds (`NETWORK_TIMEOUT_MS`) if a
  stored copy exists. The late answer is still stored. Without a stored copy there is no limit.
- **Move operator data along:** on activation the configuration and logos of the old caches
  are taken over before those are deleted.
- **Missing configuration:** a 404 for `custom_data.yaml` is stored as such, so the example also
  appears offline. A 200 with HTML counts as missing only if it is the app's own start page
  (servers that answer unknown addresses with `index.html`). Any other HTML is an error and is
  never stored. This refines the rule "only on 404" of ADR 0008.
- The service worker does not handle requests made by the editor: it must see what is on the
  server.

The basic rule stays: when anything inside the service worker fails, the request goes to the
network.

## Consequences

- The app shows a stored configuration after 3 seconds even if the network would have
  answered after 4. The newer one appears at the next opening.
- Every new own script or stylesheet needs `?v=` in the pages and an entry in `CORE_URLS`.
- An incomplete upload no longer breaks installed apps, but the update only arrives once all
  files are there.
- `scripts/check-sw.js` runs the service worker against a fake cache and network; changes to
  the strategy need a test there.

## Alternatives considered

- **Hashed file names** – need a build step.
- **Cache first for pages too** – configuration changes would show up one visit late, always.
- **Ask the user to reload after an update** – drivers cannot do anything with the question.
