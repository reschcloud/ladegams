# 0005 – Follow the shared design principles, with deviations

- Status: accepted
- Date: 2026-12-09

## Context

LADEGAMS is used one-handed at a charging station, often outdoors and in a hurry: the
relevant content is a single recommendation ("which card"), and it has to be readable at a
glance. The shared design principles (DESIGN.md) were written for admin interfaces with
tables, forms and settings pages.

## Decision

LADEGAMS follows the shared design principles
(<https://github.com/reschcloud/project-template/blob/main/DESIGN.md>) in these points:

- **Calm.** One task per screen: pick the station, read the recommendation. No settings, no
  diagnostics, no secondary information on the main view.
- **Few, self-explanatory controls.** One picker, two cards. Nothing is shown that cannot do
  something.
- **Works offline** without the internet (service worker, ADR 0003) and loads nothing from
  third parties: fonts and js-yaml are shipped, no CDN, no map tiles.
- **Touch:** tap targets are large, the layout is one column on phones, the picker sits at
  the bottom within thumb reach.
- **Both themes** follow `prefers-color-scheme`; `meta[name="theme-color"]` matches each
  theme.

Deliberate deviations:

- **Cards keep their glass look** (shadow, translucent surface, rotated logo). It carries
  the "card" metaphor that the app is about; flat surfaces would remove the only visual
  distinction between recommendation and alternative.
- **A small type scale** (`--f-small/medium/large`) instead of one size: the recommendation
  must be readable at arm's length while the labels stay quiet.
- **Emoji as symbols** (`?` for info, `↩️` for back, `⚠️`/`⏱️` in the configuration text)
  instead of Material Design Icons. Removing them is in
  [docs/backlog.md](../backlog.md); the text emoji come from `custom_data.yaml` and are
  content, not chrome.
- **No theme switch in the UI.** The app has no settings page; the OS setting is the only
  choice. Also in the backlog.
- **German only.** The audience is a German-speaking team; see ADR 0006.

## Consequences

New colors and sizes use the existing custom properties on `:root`, and a new color needs a
value for both themes. The deviations are visible in the backlog, so a later alignment does
not need a new ADR – only the removal of the entry.
