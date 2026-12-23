# Architecture Decision Records

Decisions with their reasons – one file per decision. What the app does is in
[README.md](../../README.md); here stands *why*.

New decision: copy [template.md](template.md), take the next number, add it to the table.
Accepted ADRs are not rewritten – a changed decision gets a new ADR and the old one gets
`Status: superseded by NNNN`.

| No. | Decision | Status | Date |
|---|---|---|---|
| [0001](0001-record-architecture-decisions.md) | Record architecture decisions as ADRs | accepted | 2026-12-09 |
| [0002](0002-license-eupl-1-2.md) | License the app under the EUPL-1.2 | accepted | 2026-12-09 |
| [0003](0003-install-and-update.md) | Install and update by unpacking a release ZIP into the web root | superseded by 0008 | 2026-12-09 |
| [0004](0004-update-check.md) | Check for new releases in the browser and show them in the info footer | accepted | 2026-12-09 |
| [0005](0005-design-principles.md) | Follow the shared design principles, with deviations | accepted | 2026-12-09 |
| [0006](0006-reschcloud-standard.md) | Follow the reschcloud project standard 1.0, with recorded deviations | accepted | 2026-12-09 |
| [0007](0007-editor-save-endpoint.md) | Save the configuration from the editor through an optional PHP endpoint | accepted, amended by 0009, 0010, 0013 | 2026-12-14 |
| [0008](0008-operator-data-outside-the-release.md) | Keep operator data out of the release; ship the example under its own name | accepted, amended by 0011 | 2026-12-14 |
| [0009](0009-two-operating-modes.md) | Two operating modes: manual YAML or web-managed, switched only on the server | accepted, amended by 0012 | 2026-12-14 |
| [0010](0010-list-logos-on-the-server.md) | List the logos on the server to reuse them in the editor | accepted | 2026-12-15 |
| [0011](0011-consistent-offline-cache.md) | Keep the offline cache consistent per version, with a time limit for the network | accepted | 2026-12-22 |
| [0012](0012-unknown-operating-mode.md) | Decide the operating mode only on a clear answer of the server | accepted | 2026-12-22 |
| [0013](0013-limits-of-the-endpoint-protection.md) | Record what the save endpoint does not protect against | accepted | 2026-12-22 |
| [0014](0014-split-the-editor-script.md) | Split the editor script into classic scripts that share one object | accepted | 2026-12-23 |
