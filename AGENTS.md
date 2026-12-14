# AGENTS.md

Instructions for coding agents working on LADEGAMS. This file is the single source of
truth; `CLAUDE.md` only points here. Keep it current: when a command, an invariant or a
convention changes, change it here in the same commit.

Follows the reschcloud project standard 1.0
(<https://github.com/reschcloud/project-template/blob/main/STANDARD.md>), with the
deviations in [ADR 0006](docs/adr/0006-reschcloud-standard.md).

## Overview

LADEGAMS tells the drivers of a company fleet which of their charging cards to use at a
given charging station. Self-hosted, one operator per installation, a handful of users per
company, no accounts. The app is static; the only server-side code is the optional editor
endpoint `app/editor-api.php` (ADR 0007).

Stack: static HTML, CSS and JavaScript; `custom_data.yaml` is parsed in the browser by the
bundled js-yaml 4.1.1; the SUSE font is shipped; a service worker makes the app work
offline. Deploy by copying `app/` to a web root – there is no build step, no dependency
install and no test framework. PHP (7.4+) is optional and only used to save from the
editor.

## Commands

```sh
# verify: run before finishing a change
node scripts/check.js
php scripts/check-php.php   # editor endpoint; needs the PHP CLI (CI runs it)

# run locally (all paths are relative, no edits needed)
python3 -m http.server 8000 --directory app

# release (see "Release")
./scripts/release.sh X.Y.Z

# GitHub settings: Dependabot alerts and security updates must be on (--check to verify)
./scripts/github-settings.sh
```

## Architecture

- `app/index.html`, `app/app.js` – main page: station picker (YAML order, first operator
  selected), two recommendation cards, operator header.
- `app/info.html`, `app/info.js` – info page from `meta`: title, intro, paragraphs, optional
  privacy/imprint links, installed version and update hint.
- `app/style.css` – all styles, custom properties on `:root`, light/dark via
  `prefers-color-scheme`.
- `app/custom_data.yaml` – the whole configuration; `app/custom_images/` – the logos it
  refers to.
- `app/sw.js`, `app/sw-register.js` – offline cache: precache of the app shell, network-first
  for pages and the YAML, stale-while-revalidate for everything else.
- `app/version.js`, `app/update-check.js` – installed version and the daily release check.
- `app/editor.html`, `app/editor.js`, `app/editor-lib.js` – configuration editor for
  maintainers: forms for `custom_data.yaml`, live preview, saving on the server through
  `editor-api.php` or export as YAML or as a ZIP with `custom_data.yaml` and
  `custom_images/`. `editor-lib.js` holds the DOM-free logic (model,
  YAML emitter, ZIP writer, validation) and is covered by `scripts/check.js`.
- `app/editor-api.php` – optional save endpoint for the editor (ADR 0007): login with one
  password per installation, writes `custom_data.yaml`, `custom_images/` and
  `custom_backups/`. Covered by `scripts/check-php.php`.
- `scripts/` – `check.js` and `check-php.php` (verification), `release.sh`,
  `github-settings.sh`.

## Invariants and pitfalls

- **No `<base>` element in the HTML pages.** All paths are relative; a wrong base URL
  silently breaks every asset (stylesheet, scripts, images, YAML) while the HTML itself still
  renders.
- **The service worker must fail open.** When the cache API is unavailable (private mode) or
  a handler throws, the request goes to the network. It must never turn a working request
  into a network error. `CACHE_VERSION` in `app/sw.js` equals the release version and is set
  by `scripts/release.sh`; add every new shell file to `PRECACHE_URLS`.
- `custom_data.yaml` is both the shipped example and the live configuration format. Operator
  IDs are strings (the picker compares them strictly), cards are passed by YAML alias
  (`&bmw` / `*bmw`), logo paths are case-exact, and the operator field is `operator_info`
  (underscore), as read by `app.js`.
- `operator_info` opens the `<dialog id="infoDialog">` on every selection by the user (not on
  first load) and can only be closed with "Verstanden": `cancel` (Esc) is prevented, a click
  next to the dialog does nothing. Do not add a second close path without asking.
- Never give focus back to `#operatorSelect` after the dialog: iOS re-opens the native picker
  whenever a focused `<select>` regains focus. `openOperatorInfo` blurs the select before
  `showModal()`; `closeOperatorInfo` moves focus to `main` after a short delay.
- The editor is a maintenance tool, not part of the app: keep `editor.*` and
  `editor-api.php` out of `PRECACHE_URLS` (the service worker never handles `.php`) and
  `noindex`; the only entry point is the "Konfiguration" link in the
  info footer. Its YAML output must stay round-trip-stable — `scripts/check.js` parses
  `custom_data.yaml` through `editor-lib.js` and compares the result; keep that green when
  changing the emitter.
- Logo handling in the editor: uploaded files are kept in memory, referenced as
  `./custom_images/<name>` and either sent to `editor-api.php` or exported together with the
  YAML as a store-only ZIP (`editor-lib.js`, no dependency).
- Links from the configuration go through `safeLink` in `info.js` (absolute `https:`,
  `http:`, `mailto:` only), logos through `localImage` in `app.js` (own origin only); text
  from it is set with `textContent` or escaped. The editor checks that its YAML parses
  again before every save or export – keep that when touching the emitter.
- `editor-api.php` is the attack surface of an installation (ADR 0007). It writes only
  `custom_data.yaml`, new files `custom_images/<name>.<png|jpg|jpeg|webp|svg>` with exactly
  one dot (regexes end in `\z`, never `$`), `custom_images/.htaccess` and
  `custom_backups/`; never a path or file type from the client, never over an existing
  logo. Every request is a `POST` with `Content-Type: application/json` and
  `X-Ladegams-Editor: 1`; changes need login, the session token and HTTPS (only `php -S`
  is exempt, never 127.0.0.1). SVGs are parsed and rebuilt from the allowlists
  `SVG_ELEMENTS`/`SVG_ATTRIBUTES` – extend those lists, never add a deny-list. Writes go
  through a temporary file and `rename`, after a backup and a version check. Do not loosen
  any of this without a new ADR; extend `scripts/check-php.php` with every change.
- No first-visitor setup: the password hash lives in `custom_editor.php`, which the operator
  uploads by FTP. The endpoint only computes its content.
- Preserve the deployed `custom_data.yaml`, `custom_images/`, `custom_editor.php` and
  `custom_backups/` during upgrades – they are the operator's data, not the project's, and
  never in the repository or the release ZIP (`.gitignore`).
- The browser loads nothing from third parties. The only outgoing request is the update check
  against `api.github.com`; it stays off-switchable and must not gain a payload.
- Never commit secrets or real personal data. Operator configurations live in the deployed
  `custom_data.yaml`, not in the repository.

## Tests

There is no test framework. `node scripts/check.js` verifies JavaScript syntax, the
manifest, `custom_data.yaml` structure, unique operator IDs and the existence of every
referenced logo (case-sensitive). `php scripts/check-php.php` lints the PHP files and runs
the editor endpoint on PHP's built-in server through setup, login, logo uploads and the SVG
rebuild, saving, conflict, logout, lockout and a broken access file (about 15 s, because
failed logins are slowed down). The SVG part needs the PHP extension `dom` (Fedora:
`php-xml`); without it the test says so and checks only the refusal. CI runs
both together with `reuse lint`, `shellcheck` and a gitleaks scan.

Smoke test in a browser: serve a scratch copy of `app/`, check both recommendation cards and
switching operators, open `info.html` for the `meta` fields and the version, then stop the
server and reload to confirm the offline cache. `file://` is not a valid test: both pages
fetch `custom_data.yaml` over HTTP.

## Release

- Versions `MAJOR.MINOR.PATCH`: PATCH = fixes only, MINOR = new features (update without
  manual steps), MAJOR = something must be done by hand during the update.
- Write `docs/release-notes/vX.Y.Z.md` first (German, from the user's point of view; sections
  `## Neu`, `## Geändert`, `## Behoben` as needed; always `## Beim Update beachten`,
  "Nichts." if nothing), then run `./scripts/release.sh X.Y.Z`. It sets `APP_VERSION` in
  `app/version.js` and `CACHE_VERSION` in `app/sw.js`, commits, creates an annotated tag and
  pushes.
- The tag starts `.github/workflows/release.yml`: checks → `dist/ladegams.zip` → GitHub
  release with the notes. The release comes last, because the app's update check trusts
  `releases/latest`.
- Changes an operator must act on go into the upgrade notes.

## Architecture decisions

ADRs live in [docs/adr/](docs/adr/README.md), template `docs/adr/template.md`.

- Write an ADR when there were real alternatives or the reason is not obvious from the code.
  Add it to the index in the same commit.
- Accepted ADRs are not rewritten. A changed decision gets a new ADR; the old one gets
  `Status: superseded by NNNN`.
- Read the ADRs that touch an area before changing it.

## Conventions

- Language: `AGENTS.md`, ADRs, workflows, `scripts/` and commit messages in English; code
  comments, README, release notes and the UI in German (ADR 0006).
<!-- REUSE-IgnoreStart -->
- Every new source file starts with `SPDX-FileCopyrightText: <year> Michael Resch` and
  `SPDX-License-Identifier: EUPL-1.2`. Documentation (`*.md`), images and YAML are covered by
  `REUSE.toml`.
<!-- REUSE-IgnoreEnd -->
- New shipped third-party code (library, font, data set) goes into `THIRD_PARTY_NOTICES.md`,
  `REUSE.toml` and, where needed, `LICENSES/` – EUPL-compatible only.
- UI follows the shared design principles (ADR 0005); new colors and sizes use the custom
  properties on `:root` and get a value for both themes.
- Do not change behavior described in an accepted ADR without writing a new ADR.
