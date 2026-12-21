# Verification log — stage A (20.12.2026)

## Source: XPLAN (official, CC-BY)
- Endpoint: `https://ags.iplan.gov.il/arcgisiplan/rest/services/PlanningPublic/Xplan/MapServer/1` (ArcGIS 10.81, layer "קוים כחולים-תכניות מקוונות").
- 38,548 features; native CRS EPSG:2039; `maxRecordCount` 1000; pagination supported; `f=geojson` supported.
- By district (source counts): צפון 11,494 · מרכז 7,045 · דרום 6,337 · ירושלים 6,001 · חיפה 4,796 · תל-אביב 2,770 · מטה 104 · ללא מחוז 1.
- Coverage limits stated by the publisher: plans submitted online since 2011; status is accurate for district/national plans, local-authority plans are shown but their status may lag.
- Some plan numbers appear as several features (multi-part geometry, e.g. `209-0738567`); they are merged into one plan.
- `pl_rejection_date` (objection deadline) is often empty or in the past even for plans in deposit; every deadline is therefore shown as "דרוש אימות".

## Manual comparison: stored record vs. live source (5 districts)
| Plan | District | Municipality | Status (DB = source) | Mavat URL (DB = source) | Area m² DB / source `shape_area` |
|---|---|---|---|---|---|
| 101-1010123 | ירושלים | ירושלים* | אישור | …/SV4/1/1005161020/310 | 10,688 / 10,688.47 |
| 261-1540590 | צפון | שפרעם | אישור | …/SV4/1/2005507108/310 | 654 / 653.84 |
| 601-1335199 | דרום | אופקים* | הפקדה להתנגדויות/השגות | …/SV4/1/6005380620/310 | 42,396 / 42,396.39 |
| 502-0725861 | תל-אביב | בת ים | אישור | …/SV4/1/5000988941/310 | 18,123 / 18,123.71 |
| 354-1588409 | חיפה | מעלה עירון | אישור | …/SV4/1/3005535316/310 | 10,657 / 10,657.11 |

\* `plan_county_name` is empty in the source; the municipality comes from `jurstiction_area_name`.
Area is computed by PostGIS from the stored EPSG:2039 geometry, which confirms the geometry was stored without reprojection error.

## Automated
- `npm test -w server` — 23 tests: normalisation, event rules, rerun = 0 duplicates, one change = one event, source failure recorded without advancing the cursor, same-day scheduled run resumes, RLS (uninvited user sees 0 rows, anon denied, members cannot write public data), workspace isolation of cases, 30 m boundary distance check, scheduler refuses user tokens.
- `npm run e2e -w web` — 24 Playwright runs at 1440/768/390, dark + light, axe WCAG 2.2 AA tags: 0 serious/critical violations.
- Real scan rerun: 40 plans → second run 40 unchanged, 0 events, 0 new versions.
- Full national backfill (20.12.2026, ~43 min): 38,542 plans stored (38,548 source features; 6 multi-part features merged), 0 errors, 0 plans without geometry, 7 districts.
- Daily-style run right after (`xplan:2026-12-20:schedule`): 469 plans updated since 15.12 checked, 469 unchanged, 0 events, 0 duplicates.

## Early warning, context, renewal, digest, calendar, objections (21.12.2026)
- Real scan since 01.11.2026 into a fresh local DB: 3,453 plans; 464 `deposit_approaching` (status "במילוי תנאים להפקדה") and 121 `objections_stage` events, matching the plans in those states.
- Context layers (9 public PlanningPublic layers) queried live for a Tel Aviv boundary: conservation 14, national infrastructure 4, TAMA 35 texture, rail within 100 m, tree canopy 1,852, 0 layer errors.
- data.gov.il urban renewal table (resource `f65a0daf-…`): 991 complexes stored; 389 "upcoming" (initial or statutory planning), 195 of them linked to a plan in the 3,453-plan sample. Matching uses a stored `plan_key` column (spaces removed) so it is indexed under RLS: 27 s → 70 ms.
- The planning portal (mavat) requires reCAPTCHA on its data calls; filed objections are therefore not read. The UI says so and links to the plan's page.
- `npm test -w server` — 96 tests (21 new: events, legal, timeline, ICS folding/escaping, renewal parsing, context layer errors, objection package, case objections RLS, calendar, digest, renewal API).
- `npm run e2e -w web` — 30 runs at 1440/768/390, including digest and renewal screens; axe: 0 serious/critical (a small mavat link in the renewal table was enlarged to pass target-size).

## Not yet verified
- Base map tiles (OpenFreeMap) were blocked in the build sandbox; screenshots show the plans-only fallback. Real browsers load the tiles directly.
- Buildings/addresses layer (GovMap/מפ"י) not connected → no nearby-building results yet (shown explicitly in the UI).
- Supabase-hosted auth, deployment, Wix embedding and the closed-browser daily run need the accounts listed in README.
- Core Web Vitals not measured yet.
