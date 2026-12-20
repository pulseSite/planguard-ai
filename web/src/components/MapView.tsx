import { useEffect, useRef, useState } from 'react';
import * as maplibregl from 'maplibre-gl';
import type { GeoJSONSource, Map as MLMap, MapMouseEvent, StyleSpecification } from 'maplibre-gl';
import workerSrc from 'maplibre-gl/dist/maplibre-gl-worker.mjs?raw';
import type { ApiClient } from '../lib/api';
import { CATEGORY_META, fmtNum, statusCategory } from '../lib/format';
import type { Selection } from '../App';
import type { RadarFilters } from './Radar';
import { IconRings, IconRuler } from './icons';

// The worker is inlined so the custom element stays a single file (Wix-friendly).
let workerReady = false;
function ensureWorker() {
  if (workerReady) return;
  maplibregl.setWorkerUrl(URL.createObjectURL(new Blob([workerSrc], { type: 'text/javascript' })));
  try {
    maplibregl.setRTLTextPlugin('https://unpkg.com/@mapbox/mapbox-gl-rtl-text@0.3.0/dist/mapbox-gl-rtl-text.js', true);
  } catch { /* already set */ }
  workerReady = true;
}

function webglSupported(): boolean {
  try {
    const c = document.createElement('canvas');
    return !!(c.getContext('webgl2') || c.getContext('webgl'));
  } catch { return false; }
}

const FALLBACK_STYLE = (theme: 'dark' | 'light'): StyleSpecification => ({
  version: 8,
  sources: {},
  layers: [{ id: 'bg', type: 'background', paint: { 'background-color': theme === 'dark' ? '#0d1422' : '#e9eef6' } }],
});

async function resolveStyle(url: string, theme: 'dark' | 'light'): Promise<{ style: string | StyleSpecification; basemap: boolean }> {
  try {
    const r = await fetch(url, { signal: AbortSignal.timeout(4000) });
    if (!r.ok) throw new Error(String(r.status));
    return { style: await r.json(), basemap: true };
  } catch {
    return { style: FALLBACK_STYLE(theme), basemap: false };
  }
}

const MIN_PLAN_ZOOM = 9;
const BANDS = [50, 100, 200, 500];

function haversine(a: [number, number], b: [number, number]) {
  const R = 6371008.8, toR = Math.PI / 180;
  const dLat = (b[1] - a[1]) * toR, dLon = (b[0] - a[0]) * toR;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a[1] * toR) * Math.cos(b[1] * toR) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

export function MapView(props: {
  api: ApiClient; theme: 'dark' | 'light'; basemap: string; selection: Selection | null;
  onSelect: (s: Selection) => void; filters: RadarFilters; visible: boolean;
}) {
  const el = useRef<HTMLDivElement>(null);
  const mapRef = useRef<MLMap | null>(null);
  const [supported] = useState(webglSupported);
  const [note, setNote] = useState<string | null>(null);
  const [hasBasemap, setHasBasemap] = useState(true);
  const [truncated, setTruncated] = useState(false);
  const [measuring, setMeasuring] = useState(false);
  const [measure, setMeasure] = useState<[number, number][]>([]);
  const [rings, setRings] = useState(true);
  const propsRef = useRef(props);
  propsRef.current = props;
  const measuringRef = useRef(measuring);
  measuringRef.current = measuring;

  const loadPlans = async () => {
    const map = mapRef.current;
    if (!map || !map.getSource('plans')) return;
    if (map.getZoom() < MIN_PLAN_ZOOM) {
      (map.getSource('plans') as GeoJSONSource).setData({ type: 'FeatureCollection', features: [] });
      setNote('התקרבו למפה כדי להציג גבולות תוכניות');
      return;
    }
    const b = map.getBounds();
    try {
      const fc = await propsRef.current.api.get('/api/plans.geojson', {
        bbox: [b.getWest(), b.getSouth(), b.getEast(), b.getNorth()].map((n) => n.toFixed(5)).join(','),
        zoom: Math.floor(map.getZoom()), district: propsRef.current.filters.district,
      });
      for (const f of fc.features) f.properties.cat = statusCategory(f.properties.status, f.properties.stage);
      (map.getSource('plans') as GeoJSONSource | undefined)?.setData(fc);
      setTruncated(!!fc.truncated);
      setNote(fc.features.length ? null : 'אין תוכניות שנקלטו בתחום התצוגה. ייתכן שהאזור טרם נסרק — ראו מצב מקורות.');
    } catch (e: any) {
      setNote(`שגיאה בטעינת שכבת התוכניות: ${e.message}`);
    }
  };

  const addLayers = (map: MLMap) => {
    const dark = propsRef.current.theme === 'dark';
    if (!map.getSource('plans')) map.addSource('plans', { type: 'geojson', data: { type: 'FeatureCollection', features: [] }, promoteId: 'id' });
    if (!map.getSource('bands')) map.addSource('bands', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
    if (!map.getSource('measure')) map.addSource('measure', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
    const colorExpr: any = ['match', ['get', 'cat'], ...Object.entries(CATEGORY_META).flatMap(([k, v]) => [k, v.color]), '#a9b4c8'];
    map.addLayer({ id: 'bands-line', type: 'line', source: 'bands', paint: { 'line-color': dark ? '#8E7AF8' : '#6a55d8', 'line-width': 1.5, 'line-dasharray': [3, 2] } });
    if (map.getStyle().glyphs) map.addLayer({ id: 'bands-label', type: 'symbol', source: 'bands', layout: { 'symbol-placement': 'line', 'text-field': ['concat', ['to-string', ['get', 'band_m']], ' מ׳'], 'text-size': 12, 'text-font': ['Noto Sans Regular'] }, paint: { 'text-color': dark ? '#e8edf6' : '#101827', 'text-halo-color': dark ? '#101827' : '#ffffff', 'text-halo-width': 1.5 } });
    map.addLayer({ id: 'plans-fill', type: 'fill', source: 'plans', paint: { 'fill-color': colorExpr, 'fill-opacity': ['case', ['boolean', ['feature-state', 'selected'], false], 0.45, 0.18] } });
    map.addLayer({ id: 'plans-line', type: 'line', source: 'plans', paint: { 'line-color': colorExpr, 'line-width': ['case', ['boolean', ['feature-state', 'selected'], false], 3.5, 1.5] } });
    // Deposited plans also get a dashed outline so status is not conveyed by colour alone.
    map.addLayer({ id: 'plans-deposit', type: 'line', source: 'plans', filter: ['==', ['get', 'cat'], 'deposit'], paint: { 'line-color': dark ? '#ffffff' : '#101827', 'line-width': 1, 'line-dasharray': [2, 2] } });
    map.addLayer({ id: 'measure-line', type: 'line', source: 'measure', paint: { 'line-color': '#34C9C3', 'line-width': 2.5 } });
    map.addLayer({ id: 'measure-pts', type: 'circle', source: 'measure', paint: { 'circle-radius': 5, 'circle-color': '#34C9C3', 'circle-stroke-color': '#101827', 'circle-stroke-width': 2 } });
  };

  // Create the map once.
  useEffect(() => {
    if (!supported || !el.current) return;
    ensureWorker();
    let cancelled = false;
    (async () => {
      const { style, basemap } = await resolveStyle(propsRef.current.basemap, propsRef.current.theme);
      if (cancelled || !el.current) return;
      setHasBasemap(basemap);
      const map = new maplibregl.Map({
        container: el.current, style, center: [34.85, 32.05], zoom: 10.5, minZoom: 6, maxZoom: 19,
        maxBounds: [[33.5, 29], [36.6, 33.8]], attributionControl: false, dragRotate: false, pitchWithRotate: false,
      });
      map.addControl(new maplibregl.AttributionControl({ compact: true, customAttribution: 'גבולות תוכניות: מינהל התכנון — XPLAN (CC-BY)' }), 'bottom-left');
      map.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'top-right');
      map.addControl(new maplibregl.ScaleControl({ unit: 'metric' }), 'bottom-left');
      mapRef.current = map;
      let selectedId: number | null = null;
      map.on('style.load', () => { addLayers(map); loadPlans(); });
      map.on('moveend', () => { clearTimeout((map as any)._pgT); (map as any)._pgT = setTimeout(loadPlans, 250); });
      map.on('click', (e: MapMouseEvent) => {
        if (measuringRef.current) { setMeasure((m) => [...m, [e.lngLat.lng, e.lngLat.lat]]); return; }
        const f = map.queryRenderedFeatures(e.point, { layers: ['plans-fill'] })[0];
        if (f) propsRef.current.onSelect({ planNumber: String(f.properties.plan_number), source: 'map' });
      });
      map.on('mousemove', 'plans-fill', () => { map.getCanvas().style.cursor = measuringRef.current ? 'crosshair' : 'pointer'; });
      map.on('mouseleave', 'plans-fill', () => { map.getCanvas().style.cursor = measuringRef.current ? 'crosshair' : ''; });
      (map as any)._pgSelect = (id: number | null) => {
        if (selectedId !== null) map.setFeatureState({ source: 'plans', id: selectedId }, { selected: false });
        selectedId = id;
        if (id !== null) map.setFeatureState({ source: 'plans', id }, { selected: true });
      };
    })();
    return () => { cancelled = true; mapRef.current?.remove(); mapRef.current = null; };
  }, [supported]);

  // Theme → swap basemap style; layers are re-added on style.load.
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    resolveStyle(props.basemap, props.theme).then(({ style, basemap }) => { setHasBasemap(basemap); map.setStyle(style as any); });
  }, [props.basemap, props.theme]);

  useEffect(() => { loadPlans(); }, [props.filters.district]);
  useEffect(() => { if (props.visible) setTimeout(() => mapRef.current?.resize(), 50); }, [props.visible]);

  // Selection from list/search → fly there, highlight, draw distance bands.
  useEffect(() => {
    const map = mapRef.current;
    const sel = props.selection;
    if (!map) return;
    if (!sel) { (map as any)._pgSelect?.(null); (map.getSource('bands') as GeoJSONSource | undefined)?.setData({ type: 'FeatureCollection', features: [] }); return; }
    if (sel.source !== 'map' && sel.lon && sel.lat) map.flyTo({ center: [sel.lon, sel.lat], zoom: Math.max(map.getZoom(), 15), duration: matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 900 });
    props.api.get(`/api/plans/${encodeURIComponent(sel.planNumber)}`).then((d) => {
      (map as any)._pgSelect?.(Number(d.plan.id));
      if (sel.source !== 'map' && !(sel.lon && sel.lat) && d.plan.geometry) {
        const coords: [number, number][] = d.plan.geometry.coordinates.flat(2);
        const bounds = coords.reduce((b, c) => b.extend(c), new maplibregl.LngLatBounds(coords[0], coords[0]));
        map.fitBounds(bounds, { padding: 80, maxZoom: 16, duration: 0 });
      }
    }).catch(() => {});
    if (rings) {
      props.api.get(`/api/plans/${encodeURIComponent(sel.planNumber)}/bands.geojson`, { bands: BANDS.join(',') })
        .then((fc) => (map.getSource('bands') as GeoJSONSource | undefined)?.setData(fc)).catch(() => {});
    } else (map.getSource('bands') as GeoJSONSource | undefined)?.setData({ type: 'FeatureCollection', features: [] });
  }, [props.selection?.planNumber, rings]);

  useEffect(() => {
    const src = mapRef.current?.getSource('measure') as GeoJSONSource | undefined;
    src?.setData({ type: 'FeatureCollection', features: [
      ...measure.map((c) => ({ type: 'Feature' as const, properties: {}, geometry: { type: 'Point' as const, coordinates: c } })),
      ...(measure.length > 1 ? [{ type: 'Feature' as const, properties: {}, geometry: { type: 'LineString' as const, coordinates: measure } }] : []),
    ] });
  }, [measure]);

  const total = measure.slice(1).reduce((s, c, i) => s + haversine(measure[i]!, c), 0);

  if (!supported) {
    return (
      <div className="state" role="alert">
        המפה אינה נתמכת בדפדפן זה (WebGL לא זמין). כל המידע זמין ברשימת התוצאות ובכרטיס התוכנית.
      </div>
    );
  }

  return (
    <>
      <div ref={el} className="map" role="region" aria-label="מפת תוכניות. גבולות תוכניות לפי סטטוס; בחירת תוכנית פותחת את הכרטיס שלה. חלופה נגישה: רשימת התוצאות." />
      <div className="map-tools">
        <button className="btn" aria-pressed={measuring} onClick={() => { setMeasuring((m) => !m); setMeasure([]); }} title="מדידת מרחק">
          <IconRuler /><span className="sr-only">מדידת מרחק</span>
        </button>
        <button className="btn" aria-pressed={rings} onClick={() => setRings((r) => !r)} title="טווחי מרחק סביב התוכנית הנבחרת">
          <IconRings /><span className="sr-only">טווחי מרחק 50/100/200/500 מ׳</span>
        </button>
      </div>
      {(note || !hasBasemap || truncated) && (
        <div className="map-note" role="status">
          {note && <div>{note}</div>}
          {truncated && <div>מוצגות 1,500 התוכניות המעודכנות ביותר בתחום. התקרבו לפירוט מלא.</div>}
          {!hasBasemap && <div className="muted">מפת הרקע אינה זמינה כרגע; מוצגים גבולות התוכניות בלבד.</div>}
        </div>
      )}
      {measuring && (
        <div className="measure-out" role="status" aria-live="polite">
          {measure.length < 2 ? 'לחצו על המפה לסימון נקודות מדידה' : <>מרחק: <bdi className="num">{fmtNum(Math.round(total))}</bdi> מ׳ (מדידה גאודזית, לצורך התמצאות)</>}
        </div>
      )}
      <div className="legend" aria-label="מקרא">
        <strong>מקרא — סטטוס תוכנית</strong>
        <ul>
          {Object.entries(CATEGORY_META).map(([k, v]) => (
            <li key={k}><span className="sw" style={{ borderColor: v.color, background: `${v.color}33`, borderStyle: k === 'deposit' ? 'dashed' : 'solid' }} />{v.label}</li>
          ))}
          {rings && <li><span className="sw" style={{ borderColor: 'var(--violet)', borderStyle: 'dashed' }} />טווחי 50/100/200/500 מ׳ (סינון בלבד)</li>}
          <li className="muted">שכבת מבנים: לא מחוברת עדיין</li>
        </ul>
      </div>
    </>
  );
}
