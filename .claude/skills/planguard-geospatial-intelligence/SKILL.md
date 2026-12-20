---
name: planguard-geospatial-intelligence
description: Use for any PlanGuard map, layer, spatial query or distance/impact calculation work, to keep CRS, licensing, geometry quality and claims about proximity correct.
---

# PlanGuard geospatial checklist

## Data in
- Record for every layer: source id, licence, attribution, capture date, native CRS, geometry quality (`source` / `repaired` / `missing`).
- XPLAN native CRS is EPSG:2039. Request `outSR=2039`, store `geom_itm` (2039) for measurement and `geom` (4326) for display. Repair with `ST_MakeValid`, keep polygons only (`ST_CollectionExtract(...,3)`).
- Multi-part plans arrive as several features: query ordered by `pl_number, objectid` and union them.
- A base map or layer is added only with a clear licence (e.g. OpenFreeMap/OSM ODbL with attribution). MapLibre itself provides no data.

## Measuring
- Distances are from the plan boundary, never the centroid: `ST_Distance(b.geom_itm, p.geom_itm)` with `ST_DWithin` pre-filter on GiST indexes.
- Bands (50/100/200/500 m, editable) are filters. Never write or display "נפגע" from a radius.
- When a building/address layer is missing for an area, say so explicitly (`coverage: no_buildings_layer` / `no_buildings_in_range`).
- Before claiming accuracy, compare ≥10 distances manually against an independent tool and record the sample.

## Map UI
- Load by viewport (`/api/plans.geojson?bbox&zoom`), simplify by zoom, cap results and tell the user when truncated. Never ship the whole country on first load.
- Legend for every visible layer; status not by colour alone (dash for deposit).
- WebGL unavailable → list fallback message; basemap unreachable → plans-only fallback style with a note.
- 3D/shadow/view analyses only with verified heights and terrain, labelled as simulation.
