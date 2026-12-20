---
name: planguard-ui-command-center
description: Use when designing or changing any PlanGuard screen or component (radar, map, plan card, cases, sources, settings) to keep the map-first RTL command-center design consistent, accessible and backed by real actions and data.
---

# PlanGuard UI — command center

## Before writing UI
1. Name the user action the screen solves in one sentence ("see which plans changed near my area since yesterday"). No action, no screen.
2. Sketch the wireframe in text: where the feed, map and context panel sit at 1440, 768 and 390 px. On ≤900 px it is tabs + bottom sheet, never three panels.
3. Reuse tokens from `web/src/styles/app.css` (`--bg`, `--surface`, `--accent`, `--amber`, `--red`, `--green`, `--violet`, radii, `--t-fast/--t-med`). Add a token rather than a one-off colour.

## While building
- Every button does something real. No decorative KPI: each KPI card is a working filter with a stated time window.
- Every value shows its source and time; gaps use `.gap-box` with words, not just grey.
- Status is never colour-only: pair colour with text, dash pattern or icon.
- Identifiers and numbers: `<bdi className="num ltr">` (tabular numerals, bidi-isolated).
- States to implement for each data view: loading (skeleton), empty (explain why), error (role="alert"), partial/truncated, stale data, offline.
- Motion 150–300 ms, only to reflect an action; `prefers-reduced-motion` turns it off. Never animate over the map in a way that hides data.
- Keyboard: every control reachable, visible focus, Esc closes overlays, Ctrl/Cmd+K palette.
- Do not move on to a second screen until the first one runs on real data (or a labelled fixture).

## Wording (plain Hebrew)
- The users are not technical. No unexplained English or system names on screen: say "מאגר התוכניות של מנהל התכנון", not XPLAN; "מפתח החיבור למודל", not API key; field names (pl_*) never appear.
- Short sentences, one idea each. Lead with what the user can do or must check, then the detail.
- Allowed as-is: PDF, AI (in "טיוטת AI"), units (מ"ר, דונם, KB) and plan numbers.
- Impacts are "השפעה אפשרית"; drafts are labelled "טיוטה" and say what must be verified.

## Plan card order
1. Header: name, number, status chip, deadline (with "דרוש אימות" until verified).
2. "נקודות אפשריות להתנגדות" (AI draft, with evidence per point).
3. "מה התוכנית קובעת" (land uses, flagged marks).
4. Changes timeline, facts table, nearby buildings.
5. Documents: download stored files, upload PDF, link to the official site.
Each section: one heading, content, then a one-line source with capture time.

## Check before done
- Run `npm run e2e -w web` and look at the screenshots in `web/qa-screenshots/` for 1440/768/390 in dark and light.
- No horizontal scroll, no overlaps, text contrast AA in both themes.
