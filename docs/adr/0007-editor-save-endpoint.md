# 0007 – Save the configuration from the editor through an optional PHP endpoint

- Status: accepted; operating modes amended by [0009](0009-two-operating-modes.md), logo list added by [0010](0010-list-logos-on-the-server.md), limits recorded in [0013](0013-limits-of-the-endpoint-protection.md)
- Date: 2026-12-14

## Context

The editor (`app/editor.html`) builds `custom_data.yaml` in the browser and offers it as a
download; operators then copy it to the server by FTP. Operators asked for a real online
editor that saves in place.

A browser cannot write to a web server by itself: saving needs code on the server that
accepts a write, checks it and stores it. Whatever does that is the largest attack surface
of the installation. On shared hosting all sites of an account run as one system user, so
a write endpoint that can be tricked into storing an executable file (`shell.php`,
`logo.php.png`, `../index.php`) hands over the whole account – including a WordPress
installation and its database credentials next door. A milder failure is stored script in
the app's origin (an SVG or a link with `javascript:`), which the service worker would make
persistent.

The installations run on ordinary web hosting (IONOS, Strato, all-inkl, WordPress hosting).
PHP is the only server runtime available there almost everywhere; Node or Python need
pricier plans, WebDAV is rarely enabled for customers.

## Decision

- **One optional PHP file, `app/editor-api.php`.** The app stays static. Without PHP or
  without an access file the editor works as before (download only) and hides the server
  panel.
- **What it may write:** `custom_data.yaml`, new files in `custom_images/` whose name
  matches `^[A-Za-z0-9][A-Za-z0-9_-]{0,80}\.(png|jpg|jpeg|webp|svg)\z` (exactly one dot,
  `\z` because `$` also matches before a trailing newline), `custom_images/.htaccess`, and
  its own folder `custom_backups/` (backups, login state, lock file). Nothing else, no paths
  from the client. Existing logos are never overwritten (identical content excepted) – not
  even files the operator placed by FTP; the editor picks another name instead. The logo
  folder is capped at 300 files and 50 MB.
- **Logos one per request** (action `logo`), the YAML separately (action `save`), so that no
  request exceeds a typical `post_max_size`.
- **Raster logos** are checked by magic bytes and must not contain `<?php`.
- **SVG logos are rebuilt, not filtered.** The endpoint parses them with DOM (`LIBXML_NONET`,
  no external entity loader, no DTD loading) and writes a new document that contains only
  SVG elements and attributes from an allowlist, without comments, processing instructions
  or DOCTYPE. Script, `foreignObject`, animation, event attributes and foreign namespaces
  simply do not survive, whatever prefix or encoding they use. Before parsing: UTF-8 only,
  no control characters, at most one DOCTYPE without external identifier; internal entities
  only with plain text values (as Illustrator writes them). References outside the document
  (`url()` other than `#id`, `href` other than `#id` or an embedded raster image, CSS
  escapes, `@import`) reject the file: a logo that loads from elsewhere is broken anyway.
  Without the `dom` extension SVG uploads are refused with a hint. The editor rebuilds SVGs
  the same way in the browser (`editor-lib.js`, same allowlists, compared by
  `scripts/check.js`), so a ZIP export without PHP carries the same cleaned logos; the
  server still rebuilds every upload, because it cannot trust the browser.
  *Earlier draft:* a regex deny-list. Three independent reviews found bypasses (namespace
  prefixes, XHTML elements, encodings, a trailing newline in the name); an allowlist on a
  parsed tree has no such gaps.
- **Second layer for logos:** `custom_images/.htaccess` sends `X-Content-Type-Options:
  nosniff` and a sandboxing `Content-Security-Policy` when a logo is opened directly. Only
  `mod_headers` directives, inside `<IfModule>`, because a disallowed directive would turn
  every logo into a 500; the editor reports a 500 on a freshly saved logo.
- **YAML:** the endpoint checks only UTF-8 without control characters, a size limit and
  the presence of `meta:` and `operators:`; it does not parse YAML (PHP has no YAML parser
  on typical hosting). Content is validated in the browser only: the editor checks before
  every save and export that its own output parses again; the emitter quotes texts that a
  block scalar cannot carry (leading spaces, non-printable characters) and keys that are not
  plain names. Whoever holds the password can therefore store a YAML the app cannot read –
  that breaks the app for everyone but stays inside it: links and logos are filtered when
  the app renders them, and every save leaves a backup.
- **App side:** links from the configuration only as absolute `https:`, `http:` or `mailto:`
  (also the update link); logos only from the app's own origin – the app loads nothing from
  third parties even with a hostile configuration. The editor flags foreign logo paths as
  errors.
- **One password per installation.** Only its hash lives in `custom_editor.php`, created
  by the operator: the endpoint computes the file content, the operator uploads it by FTP.
  There is no first-visitor setup – uploading the file proves access to the server.
  Passwords have at least 16 characters and at most 72 bytes (bcrypt ignores the rest);
  null bytes are refused (bcrypt would cut there, so `password\0anything` would match).
  A broken access file counts as "invalid", not as an error, and OPcache is told to drop it
  so that a new one applies at once.
- **Session and requests:** session cookie `HttpOnly`, `SameSite=Strict`, always `Secure`
  (only `php -S` is exempt; not tied to the detected scheme, because `X-Forwarded-Proto`
  can be sent by anyone), with a name derived from the installation's folder so that two
  installations on one domain do not share it; bound to the current hash; idle timeout two
  hours, extended only by requests with a valid token. A session is started only by a
  login or when its cookie is present – anonymous requests leave no session files. Every
  request is a `POST` with JSON and the header `X-Ladegams-Editor: 1` (foreign pages cannot
  send it without a CORS preflight, which is never answered); a foreign `Origin` is
  refused, and under HTTPS so is an `http:` origin of the same host; changes need the
  per-session token. Only `Content-Type: application/json` is accepted.
  Before login a request may carry 64 KB, after it 4 MB. Login, setup and saving require
  HTTPS – except on PHP's built-in test server (`PHP_SAPI === 'cli-server'`); an exception
  for 127.0.0.1 would cover every request behind a reverse proxy on the same host. A token
  that changed because of a login in another window makes the editor fetch the new one and
  retry once.
- **Login limit:** ten failures within 15 minutes lock the login for all clients until the
  window ends. Each attempt is counted *before* the password is checked and written to
  disk; a failed write refuses the login. A correct password resets the counter. The
  counter file is locked only briefly and without waiting – a concurrent attempt gets 429
  instead of queueing – and the password check runs outside the lock; each failure then
  costs a second. A counter file that cannot be read counts as locked. No IP addresses are
  stored. Computing an access file (`hash`, bcrypt) is limited the same way to 30 per
  15 minutes, so that nobody can keep the server busy before an access file exists.
- **Safe writing:** under a lock, compare the version the editor started from (SHA-256 of
  the file) and refuse with a conflict if it changed, unless the user confirms. An unchanged
  YAML writes nothing. Otherwise back up the current file (last 20 kept, no backup if the
  newest one has the same content; names in UTC), then write to a temporary file and
  `rename` it into place.
- The service worker never handles `.php`.
- **Data on update:** `custom_editor.php` and `custom_backups/` are operator data like
  `custom_data.yaml` and `custom_images/`; none of them is in the release ZIP, so they
  survive an update that is unpacked over the installation (ADR 0008).
- **Pages:** `index.html`, `info.html` and `editor.html` carry a Content Security Policy
  (`<meta>`): scripts, styles, fonts and images only from the app itself (images also
  `data:` and `blob:` for the editor preview), connections only to the app and
  `api.github.com`. `editor.js` refuses to run inside a frame. The service worker never
  handles the editor's files.
- **PHP 8.1 or newer.** Older versions are out of security support.

## Consequences

- An installation with PHP now has server-side code. `scripts/check-php.php` exercises the
  endpoint in CI (built-in PHP server); every change to it keeps that test green.
- The web server user needs write access to the app folder and `custom_images/`. Without it,
  the editor says so and saving fails cleanly.
- On a server without PHP, `custom_editor.php` would be delivered as text and expose the
  hash. The editor offers the setup only when the endpoint answers, i.e. when PHP runs.
- A forgotten password is reset by uploading a new `custom_editor.php`; that signs out all
  sessions.
- Logos are never overwritten or deleted by the endpoint; unused ones stay until the
  operator removes them by FTP. Restoring a YAML backup therefore always finds its logos.
- SVG logos are stored in a normalized form (same drawing, different bytes).
- The global login lockout lets an attacker keep the editor locked; the app and FTP access
  are unaffected. Accepted for a handful of maintainers.
- `custom_backups/` is closed to the web by an `.htaccess` the endpoint creates (Apache);
  on other servers the backups are readable, which reveals only former versions of an
  already public file. The README gives the equivalent nginx rules. If the endpoint cannot
  write `custom_images/.htaccess`, the logo response carries a warning that the editor
  shows.
- Whoever gets an operator to upload a prepared `custom_editor.php` knows its password. The
  README tells operators to create the file only in their own editor.
- The editor is switched off for good by deleting `custom_editor.php`; `editor-api.php`
  returns with every update and is harmless without it.

## Alternatives considered

- **WordPress plugin** – would reuse WordPress login and roles, but ties the app to
  WordPress, adds a second distribution and runs inside WordPress with the same blast
  radius.
- **WebDAV** – no own code, but rarely available on shared hosting.
- **Node, Python or Go service** – not available on typical hosting, no benefit for a few
  dozen lines of write logic.
- **Git-based editing (API commit, CI deploys by SFTP)** – no code on the server, but a
  repository, a token and CI per operator; too much for the target group.
- **External storage service** – contradicts "the browser loads nothing from third
  parties".
- **Several user accounts** – not needed for a handful of maintainers per company.
- **Converting SVG to PNG in the browser** – would remove SVG from the server entirely, but
  the server cannot rely on the browser (anyone with the password can call the endpoint
  directly) and logos would lose their vector form. Rejected in favour of the allowlist.
- **Regex deny-list for SVG** – the first draft; see above.
