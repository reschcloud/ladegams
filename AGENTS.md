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
bundled js-yaml 4.3.3; the SUSE font is shipped; a service worker makes the app work
offline. Deploy by copying `app/` to a web root – there is no build step, no dependency
install and no test framework. PHP (8.1+) is optional and only used to save from the
editor.

## Commands

```sh
# verify: run before finishing a change
node scripts/check.js        # optional argument: another custom_data.yaml to check
php scripts/check-php.php   # editor endpoint; needs the PHP CLI (CI runs it with 8.1 and 8)

# run locally (all paths are relative, no edits needed)
python3 -m http.server 8000 --directory app

# release (see "Release")
./scripts/release.sh X.Y.Z   # NODE=/path PHP=/path if they are not in PATH

# GitHub settings: Dependabot alerts, security updates and private vulnerability
# reporting must be on (--check to verify)
./scripts/github-settings.sh
```

## Architecture

- `app/index.html`, `app/app.js` – main page: station picker (YAML order, first operator
  selected), two recommendation cards, operator header.
- `app/info.html`, `app/info.js` – info page from `meta`: title, intro, paragraphs.
- `app/config.js` – loading the configuration, shared by all three pages: `fetchConfig` with the
  example fallback, `loadConfig`, error kinds `network`/`server`/`content` with their texts
  (`configErrorText`), `safeLink`, `localImage`. Loaded before the page's own script.
- `app/footer.js` – the footer shared by `info.html` and `editor.html`: privacy/imprint links
  from `meta` (`safeLink`), installed version, update hint and switch. On both pages the footer sits at the end of
  the page; the editor's loads the links itself (`data-load-links="true"`).
- Icons are Material Design Icons (Apache-2.0, `THIRD_PARTY_NOTICES.md`), embedded as
  inline SVG paths (`<svg class="icon">` in the pages, `ICONS` in `editor-core.js`), never as
  a font or a remote file. Add a new icon by copying its path from `@mdi/svg` and listing
  it in the notices. The logo in the top bar links to `index.html` (`.brand-home`).
- `app/style.css` – all styles. App, info page and editor share one set of tokens on
  `:root` (surfaces `--panel`/`--surface-2`/`--input`, text `--ink`/`--text`/`--muted`,
  controls `--primary`/`--control-border`/`--focus`, states `--danger`/`--success`/`--warn-*`),
  each with a light and a dark value via `prefers-color-scheme`; the editor only adds sizes
  (`--ed-font-*`, `--ed-gutter`). Keyboard focus is one global `:focus-visible` rule.
- `app/custom_data.example.yaml` and `app/example_images/` – the shipped example. The
  operator's own configuration is `app/custom_data.yaml` with logos in `app/custom_images/`;
  neither is in the repository or the release ZIP. The app falls back to the example only
  when `custom_data.yaml` answers 404 or with the app's own start page; any other HTML is an
  error (`config.js`, ADR 0008, 0011).
- `app/sw.js`, `app/sw-register.js` – offline cache (ADR 0011): precache of the app shell
  (`CORE_URLS` required, `EXTRA_URLS` optional), network-first with a time limit of 3 s for
  pages and the YAML, stale-while-revalidate for everything else. Requests from the editor are
  not handled.
- `app/version.js`, `app/update-check.js` – installed version and the daily release check.
- `app/editor.html`, `app/editor*.js` – configuration editor for
  maintainers: forms for `custom_data.yaml`, live preview, saving on the server through
  `editor-api.php` or export as YAML or as a ZIP with `custom_data.yaml` and
  `custom_images/`. `editor-lib.js` holds the DOM-free logic (model,
  YAML emitter, ZIP writer, validation, SVG rebuild for the ZIP) and is covered by
  `scripts/check.js`. The interface is split into `editor-core.js` (state, helpers, frame
  check), `editor-preview.js`, `editor-logos.js`, `editor-server.js` (mode, login, saving,
  backups) and `editor.js` (forms, checks, loading, files, start). They share
  `window.EditorApp` (ADR 0014): shared state only as `S.x`, functions of another part only
  as `E.x()`, published with `Object.assign(E, { … })`.
- `app/editor-api.php` – optional save endpoint for the editor (ADR 0007): login with one
  password per installation, writes `custom_data.yaml`, `custom_images/` and
  `custom_backups/`. Covered by `scripts/check-php.php`.
- `scripts/` – `check.js` with `check-sw.js` and `check-php.php` (verification), `release.sh`,
  `github-settings.sh`.

## Invariants and pitfalls

- **No `<base>` element in the HTML pages.** All paths are relative; a wrong base URL
  silently breaks every asset (stylesheet, scripts, images, YAML) while the HTML itself still
  renders.
- **The service worker must fail open.** When the cache API is unavailable (private mode) or
  a handler throws, the request goes to the network. It must never turn a working request
  into a network error. `CACHE_VERSION` in `app/sw.js` equals the release version and is set
  by `scripts/release.sh`.
- **Own scripts and styles are loaded as `file.js?v=X.Y.Z`** in the three pages, and the
  service worker caches exactly these addresses. A new file needs `?v=` with the current
  version in the pages and an entry in `CORE_URLS` (required) or `EXTRA_URLS` (optional).
  A missing core file must abort the installation, so that the previous version keeps
  running; `scripts/check.js` compares pages, `version.js` and `sw.js`.
- `custom_data.example.yaml` is both the shipped example and the reference for the
  configuration format; keep it valid (`scripts/check.js`). Operator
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
  info footer, and `editor-core.js` refuses to run in a frame. Its YAML output must stay
  round-trip-stable — `scripts/check.js` parses `custom_data.example.yaml` through
  `editor-lib.js` and compares the result; keep that green when changing the emitter. Keys
  that are not plain names are quoted; extra fields are copied without alias cycles.
- Logo handling in the editor: uploaded files are kept in memory, referenced as
  `./custom_images/<name>` and either sent to `editor-api.php` or exported together with the
  YAML as a store-only ZIP (`editor-lib.js`, no dependency). SVGs are rebuilt in the
  browser with the same allowlists as the endpoint (`sanitizeSvg`); `scripts/check.js` fails
  when the lists in `editor-lib.js` and `editor-api.php` differ – change both together.
- Links from the configuration go through `safeLink` in `config.js` (absolute `https:`,
  `http:`, `mailto:` only), logos through `localImage` in `config.js` (own origin only); text
  from it is set with `textContent` or escaped. The editor checks that its YAML parses
  again before every save or export – keep that when touching the emitter.
- `editor-api.php` is the attack surface of an installation (ADR 0007). It writes only
  `custom_data.yaml`, new files `custom_images/<name>.<png|jpg|jpeg|webp|svg>` with exactly
  one dot (regexes end in `\z`, never `$`), `custom_images/.htaccess` and
  `custom_backups/`; never a path or file type from the client, never over an existing
  logo. The only directory listing is `logos` (ADR 0010): login required, names matching
  `LOGO_NAME` of regular files in `custom_images/` only. Every request is a `POST` with `Content-Type: application/json` and
  `X-Ladegams-Editor: 1`; under HTTPS an `http:` origin is refused; changes need login, the
  session token and HTTPS (only `php -S` is exempt, never 127.0.0.1). The session cookie is
  always `Secure` outside `php -S`, named per installation, and only created by a login.
  Failed logins are counted before the password check; login and `hash` never queue
  behind a lock (429 instead). A request without a valid login leaves no session file.
  `custom_data.yaml` as a symbolic link is refused. Stylesheets in SVGs are checked as a whole
  (`css_ok`, also in `editor-lib.js`), a failing check counts as refused. What the endpoint
  does not protect against is in ADR 0013. SVGs are parsed and rebuilt from the allowlists
  `SVG_ELEMENTS`/`SVG_ATTRIBUTES` – extend those lists, never add a deny-list. Writes go
  through a temporary file and `rename`, after a backup and a version check. Do not loosen
  any of this without a new ADR; extend `scripts/check-php.php` with every change.
- No first-visitor setup: the password hash lives in `custom_editor.php`, which the operator
  uploads by FTP. The endpoint only computes its content.
- **Two operating modes (ADR 0009):** an installation is web-managed exactly when
  `custom_editor.php` exists, otherwise manual. In manual mode the endpoint accepts only
  `status` and `hash` (409 `reason: manual`); the editor shows only file actions and
  downloads plus the collapsed switch section. In web-managed mode it shows only login,
  save, backups and the export link. Mark mode-specific elements in `editor.html` with
  `data-mode="manual|web|unknown"`; never add a way to switch modes from the browser.
  `unknown` (ADR 0012) applies when the server gives no clear answer: no saving, no manual
  file actions, only retry and the export. The export is available without login.
  While saving, the forms are locked; changes made since then stay "unsaved".
  Web-managed mode shows no IDs, file names or paths (`plainView()` in `editor-core.js`,
  `validate(model, { plain: true })`): the editor assigns station IDs itself, repairs
  empty, duplicate or blank-containing ones on load (`repairOperatorIds`) and handles
  logos only by upload, replace, remove and "Vorhandenes …" (`#logoDialog`: every logo the
  configuration already uses, in both modes; web-managed also the unused files from the
  read-only endpoint action `logos`, ADR 0010). The YAML structure stays the same.
- Preserve the deployed `custom_data.yaml`, `custom_images/`, `custom_editor.php` and
  `custom_backups/` during upgrades – they are the operator's data, not the project's, and
  never in the repository or the release ZIP (`.gitignore`, ADR 0008). The release workflow
  refuses a ZIP that contains them. Example data goes into `custom_data.example.yaml` and
  `example_images/` only.
- The browser loads nothing from third parties. The only outgoing request is the update check
  against `api.github.com`; it stays off-switchable and must not gain a payload.
- Never commit secrets or real personal data. Operator configurations live in the deployed
  `custom_data.yaml`, not in the repository.

## Tests

There is no test framework. `node scripts/check.js` verifies JavaScript syntax, the
manifest, the structure of `custom_data.example.yaml`, unique operator IDs, the existence of
every referenced logo (case-sensitive), the YAML emitter and the SVG rebuild of
`editor-lib.js`, the references between the editor's scripts, loading the configuration, the update check, the versions in the pages and
the service worker against a fake cache and network (`check-sw.js`). `php scripts/check-php.php` lints the PHP files and runs
the editor endpoint on PHP's built-in server, starting like a fresh installation without
`custom_data.yaml`, through setup, throttling, login, cookie flags, logo uploads, the logo list, quota and
the SVG rebuild, saving, backups, conflict, logout, lockout and a broken access file; with
`php-cgi` also the behavior under HTTPS (`REQUIRE_CGI=1` turns a missing one into a failure; about
20 s, because failed logins are slowed down). The SVG part needs the PHP extension `dom` (Fedora:
`php-xml`); without it the test says so and checks only the refusal. CI runs
the PHP test with the oldest supported and the current version in the official `php:*-cli`
images, together with `check.js`, `reuse lint`, `shellcheck` and a gitleaks scan.

Smoke test in a browser: serve a scratch copy of `app/`, check both recommendation cards and
switching operators, open `info.html` for the `meta` fields and the version, then stop the
server and reload to confirm the offline cache. Test once without and once with an own
`custom_data.yaml`. `file://` is not a valid test: both pages fetch the configuration over
HTTP.

## Release

- Versions `MAJOR.MINOR.PATCH`: PATCH = fixes only, MINOR = new features (update without
  manual steps), MAJOR = something must be done by hand during the update.
- Write `docs/release-notes/vX.Y.Z.md` first (German, from the user's point of view; sections
  `## Neu`, `## Geändert`, `## Behoben` as needed; always `## Beim Update beachten`,
  "Nichts." if nothing), then run `./scripts/release.sh X.Y.Z`. It runs the checks, sets `APP_VERSION` in
  `app/version.js`, `CACHE_VERSION` in `app/sw.js` and `?v=` in the three pages, commits, creates an annotated tag and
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
