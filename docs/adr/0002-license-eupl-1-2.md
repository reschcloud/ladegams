# 0002 – License the app under the EUPL-1.2

- Status: accepted
- Date: 2026-12-09

## Context

LADEGAMS is published as source and is meant to be copied onto company web servers, often
by people who are not lawyers. A copyleft license keeps modifications available to the
users of those installations; a permissive one would allow closed forks of a tool that
companies hand to their drivers.

## Decision

LADEGAMS is licensed under the **European Union Public Licence 1.2** (EUPL-1.2), the same
license as the other reschcloud apps.

- The full text is in [LICENSE](../../LICENSE) and in
  [LICENSES/EUPL-1.2.txt](../../LICENSES/EUPL-1.2.txt) (for REUSE).
- Every source file carries the SPDX tags `SPDX-FileCopyrightText` and
  `SPDX-License-Identifier` (EUPL-1.2); files without comment syntax are covered by
  [REUSE.toml](../../REUSE.toml). `reuse lint` runs in CI.
- Shipped third-party components keep their licenses and are listed in
  [THIRD_PARTY_NOTICES.md](../../THIRD_PARTY_NOTICES.md): js-yaml (MIT), SUSE font (OFL-1.1).
- Brand and operator logos in `app/custom_images/` are not covered by the EUPL; they are
  trademarks of their owners (`LICENSES/LicenseRef-ThirdParty-Logos.txt`).

## Consequences

Anyone who modifies LADEGAMS and makes it available to others must publish the source under
the EUPL-1.2 or a compatible license. Internal, unmodified use needs nothing.

## Alternatives considered

- **GPL-3.0-or-later** (the license before v2) – not the standard of the other apps, and the
  EUPL is available in all EU languages, which matters for the audience.
- **MIT** – no protection against a closed fork of a tool that companies rely on.
