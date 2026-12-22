# 0013 – Record what the save endpoint does not protect against

- Status: accepted
- Date: 2026-12-22
- Amends: [0007](0007-editor-save-endpoint.md)

## Context

A review compared ADR 0007 with the code and found protections that depend on the web server
or are weaker than the text suggests. Some points were fixed; the rest are limits an operator
has to know.

## Decision

Fixed in the code and covered by `scripts/check-php.php`:

- A `<style>` in an SVG is checked as a whole. Comments, CDATA sections and removed elements
  split its text; checked piece by piece, `@import` or `url(` could be put together. If the
  check itself fails, the file is refused.
- Backups and `.htaccess` are written through a temporary file, like the configuration. If the
  backup folder cannot be protected, saving reports it.
- A made-up or expired session cookie leaves no session file behind.
- `custom_data.yaml` as a symbolic link is refused instead of silently replaced by a file.
- `hash` is refused as soon as an access file exists, also a damaged one.

Accepted and documented:

- **Raster images are only checked by their first bytes.** A file can be a valid image and
  contain PHP code. It is harmless because the name gets exactly one dot and an image
  extension – as long as the server never executes PHP in `custom_images/`. We do not
  re-encode images: that needs the extension `gd`, which not every host has.
- **`.htaccess` only works on Apache.** On nginx the backups and the counter of failed logins
  in `custom_backups/` are readable until the rules from the README are set. They contain no
  password and no hash; the configuration itself is public anyway.
- **`X-Forwarded-Proto` is trusted.** Whoever reaches the PHP server past the proxy can claim
  HTTPS. This only affects their own connection.
- **The lockout applies to everyone.** Ten wrong passwords lock the login for 15 minutes, also
  for the operator. FTP keeps working.

## Consequences

- The README section on nginx and reverse proxies is part of the protection and must be kept
  in step with the endpoint.
- A new image format needs the same consideration: one dot, no executable extension.

## Alternatives considered

- **Re-encode raster images with `gd`** – additional requirement, loses quality and metadata,
  and does not replace the server rule.
- **Store backups outside the web root** – many hosts give no access to such a folder,
  and the web server would need write access outside the app.
