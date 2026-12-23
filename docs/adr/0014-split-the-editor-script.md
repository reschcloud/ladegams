# 0014 – Split the editor script into classic scripts that share one object

- Status: accepted
- Date: 2026-12-23

## Context

`editor.js` had grown to almost 2,600 lines in one function, with about 20 variables that
any part could read and change. There is no build step, every own file is loaded as
`file.js?v=X.Y.Z` (ADR 0011), and the manual mode of the editor also has to open over
`file://`.

## Decision

The editor's interface consists of classic scripts, loaded by `editor.html` in this order:
`editor-core.js` (state and helpers), `editor-preview.js`, `editor-logos.js`,
`editor-server.js` and `editor.js` (forms, checks, loading, files, start).

- They share one object, `window.EditorApp` (`E`). `editor-core.js` creates it; the others
  add what they offer with `Object.assign(E, { … })`.
- State that more than one file needs lives in `E.S` and is always accessed as `S.x`. State
  used by one file only stays a local variable there.
- Things from `editor-core.js` are destructured at the top of a file; everything else is
  called as `E.x()`, at run time only, so the order of the files in between does not matter.
- The refusal to run in a frame is in `editor-core.js`: without `window.EditorApp` the other
  files stop immediately.
- `scripts/check.js` verifies the loading order and that every `E.x`, `S.x` and destructured
  name exists.

## Consequences

Each part can be read and changed on its own, and dependencies between parts are visible as
`E.`. A name that is missing in another file no longer fails as a syntax or load error but
only when it is used; the check covers that. A new editor file has to be named `editor-*.js`
(the service worker leaves those alone) and added to `editor.html`.

## Alternatives considered

- **ES modules** – do not load over `file://`, and the imports would need `?v=X.Y.Z` in every
  file, set by the release script. Imported variables are also read-only, so the shared
  state would need an object anyway.
- **A bundler** – adds a build step and dependencies to a project that is deployed by copying
  files.
- **Leave it as one file** – every change required keeping the whole file in mind.
