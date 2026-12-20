---
name: planguard-release-review
description: Use before declaring a PlanGuard feature done or deploying, to review it end to end on real paths (UI, auth, sources, mobile) and report concrete findings with file:line and fixes.
---

# PlanGuard release review

Run the real path, not a demo:
1. `npm test -w server` — dedup/rerun, change → exactly one event, source failure recorded, RLS (uninvited user sees nothing, workspaces isolated, anon denied).
2. Start API + web, then `npm run e2e -w web` — Playwright at 1440/768/390, dark and light, axe WCAG 2.2 AA tags.
3. Open the screenshots in `web/qa-screenshots/` and check: RTL alignment, overlaps, horizontal scroll, truncation, contrast, focus, empty/error/stale states.
4. Auth: two invited accounts can sign in; a third valid account without membership is refused; scheduler endpoint refuses user tokens.
5. Sources: Source Health shows the last run, counts, errors; a blocked source is visible as such (not as "no changes").
6. Performance: measure (don't assume) LCP/INP/CLS on a documented device and network before reporting them.

Report format: what works (verified, with the command or screenshot), findings as `file:line — problem — fix`, and what was not tested. If there are no findings, say so and stop; do not ask for another review round. Automated accessibility checks do not replace a manual keyboard and screen-reader pass.
