# 0001 – Record architecture decisions as ADRs

- Status: accepted
- Date: 2026-12-09

## Context

LADEGAMS is a small app, but several decisions are not obvious from the code: why there is
no build step, why the service worker caches what it caches, why the update check lives in
the browser. Until now those reasons existed only in commit messages and in the author's
head, and a later change could silently undo them.

## Decision

Decisions with real alternatives or a non-obvious reason are recorded in `docs/adr/`, one
file per decision, numbered consecutively. The template is [template.md](template.md), the
index is [README.md](README.md).

- An accepted ADR is not rewritten. If the decision changes, a new ADR is written and the
  old one gets `Status: superseded by NNNN`. Typos and links may be fixed.
- ADRs are written in English; they are part of the reschcloud standard (ADR 0006).

## Consequences

Each change that touches an ADR topic starts by reading the ADR. The index has to be kept
in step, otherwise the collection becomes useless.

## Alternatives considered

- **Reasons in code comments only** – invisible to operators and to whoever plans the next
  change; comments describe the how, not the why.
- **A single design document** – mixes current behaviour with history and grows without
  bound.
