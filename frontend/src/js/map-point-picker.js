/* DemAI — choose two arbitrary coordinates by clicking the existing MapLibre map.
   No backend changes, writes, fake air-quality scores, or user-location access.
   One OSRM driving road route is drawn when available; otherwise a visibly
   dashed straight-line guide with NO asserted road duration or distance. */
let map = null;
let enabled = false;
let from = null;
let to = null;
let sequence = 0;
let request = null;
let startMarker = null;
let endMarker = null;
let onPickMode = null;
let onDatabaseMode = null;

const $ = id => document.getElementById(id);
const SOURCE = 'demai-picked-route-v5';
const BLANK = { type: 'FeatureCollection', features: [] };

function updateText(id, text) { const el = $(id); if (el) el.textContent = text; }
function pointLabel(point) { return point ? `${point[1].toFixed(5)}, ${point[0].toFixed(5)}` : 'Not selected'; }
function validPoint(point) {
  return Array.isArray(point) && point.length === 2 &&
    Number.isFinite(point[0]) && Number.isFinite(point[1]) &&
    Math.abs(point[0]) <= 180 && Math.abs(point[1]) <= 90;
}
function showStatus(message, kind = '') {
  updateText('picked-route-status', message);
  const node = $('picked-route-status');
  if (node) node.dataset.type = kind;
}
function createLayers() {
  if (!map || !map.isStyleLoaded()) return false;
  try {
    if (!map.getSource(SOURCE)) map.addSource(SOURCE, { type: 'geojson', data: BLANK });
    if (!map.getLayer(SOURCE + '-glow')) {
      map.addLayer({ id: SOURCE + '-glow', source: SOURCE, type: 'line',
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: { 'line-color': '#55e7ff', 'line-width': 12, 'line-blur': 6, 'line-opacity': .30 } });
    }
    if (!map.getLayer(SOURCE + '-line')) {
      map.addLayer({ id: SOURCE + '-line', source: SOURCE, type: 'line',
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: { 'line-color': '#55e7ff', 'line-width': 5, 'line-opacity': .99 } });
    }
    return true;
  } catch (err) { console.warn('Map point-picker layers unavailable:', err); return false; }
}
function draw(points, dashed = false) {
  if (!createLayers()) return;
  const coordinates = points && points.length >= 2 ? points : [];
  map.getSource(SOURCE).setData(coordinates.length ? {
    type: 'Feature', properties: { generatedRoute: !dashed, notDatabaseRoute: true },
    geometry: { type: 'LineString', coordinates }
  } : BLANK);
  map.setPaintProperty(SOURCE + '-line', 'line-dasharray', dashed ? [1, 1.5] : [1, .001]);
  map.setPaintProperty(SOURCE + '-glow', 'line-opacity', dashed ? .08 : .30);
}
function removeMarker(marker) { if (marker) marker.remove(); return null; }
function drawMarker(point, label) {
  const el = document.createElement('div');
  el.className = 'demai-click-marker ' + (label === 'A' ? 'demai-click-start' : 'demai-click-end');
  el.textContent = label;
  el.setAttribute('aria-label', label === 'A' ? 'Selected starting point' : 'Selected destination');
  el.title = `${label === 'A' ? 'Start' : 'Destination'}: ${pointLabel(point)}`;
  return new window.maplibregl.Marker({ element: el, anchor: 'bottom' }).setLngLat(point).addTo(map);
}
function syncMarkers() {
  startMarker = removeMarker(startMarker);
  endMarker = removeMarker(endMarker);
  if (!map || !window.maplibregl) return;
  if (from) startMarker = drawMarker(from, 'A');
  if (to) endMarker = drawMarker(to, 'B');
}
function syncPanel() {
  updateText('picked-start', pointLabel(from));
  updateText('picked-end', pointLabel(to));
  const swap = $('picked-swap'); if (swap) swap.disabled = !from || !to;
  const reset = $('picked-reset'); if (reset) reset.disabled = !from && !to;
}
function cancelRequest() { sequence += 1; request?.abort(); request = null; }
function clearGeometryAndMarkers() { draw([]); startMarker = removeMarker(startMarker); endMarker = removeMarker(endMarker); }
function fitSelected() {
  if (!map || !from || !to || !window.maplibregl) return;
  try {
    const bounds = new window.maplibregl.LngLatBounds(from, from); bounds.extend(to);
    map.fitBounds(bounds, { padding: 95, maxZoom: 15.5, pitch: 35,
      duration: window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 0 : 600 });
  } catch (err) { console.warn('Could not zoom to chosen points', err); }
}
function safeGeometry(route) {
  const coords = route?.geometry?.coordinates;
  if (!Array.isArray(coords) || coords.length < 2 || coords.length > 100000 || !coords.every(validPoint)) return null;
  if (!Number.isFinite(route.distance) || route.distance < 0 ||
      !Number.isFinite(route.duration) || route.duration < 0) return null;
  return coords;
}
async function findRoute() {
  if (!from || !to || !enabled) return;
  cancelRequest();
  const mine = sequence;
  const a = [...from], b = [...to];
  syncPanel(); syncMarkers();
  // This guide is clearly NOT a road route, and has no time/distance estimate.
  draw([a, b], true);
  showStatus('Finding a road route…');
  updateText('picked-metrics', 'Driving route · waiting for routing service');
  fitSelected();
  const controller = new AbortController(); request = controller;
  const timeout = setTimeout(() => controller.abort(), 11000);
  try {
    const url = `https://router.project-osrm.org/route/v1/driving/${a[0].toFixed(6)},${a[1].toFixed(6)};${b[0].toFixed(6)},${b[1].toFixed(6)}?overview=full&geometries=geojson&steps=false`;
    const res = await fetch(url, { signal: controller.signal });
    if (!res.ok) throw new Error(`Routing service returned HTTP ${res.status}`);
    const body = await res.json();
    const route = body?.routes?.[0];
    const geometry = body?.code === 'Ok' ? safeGeometry(route) : null;
    if (!geometry) throw new Error(body?.code === 'NoRoute' ? 'No road route between these points' : 'No valid route geometry');
    if (mine !== sequence || !enabled) return;
    draw(geometry, false);
    const km = (route.distance / 1000).toFixed(1);
    const minutes = Math.max(1, Math.round(route.duration / 60));
    updateText('picked-metrics', `${km} km · approx. ${minutes} min driving`);
    showStatus('Road route found. Choose a different destination by clicking the map again.', 'success');
  } catch (err) {
    if (mine !== sequence || !enabled) return;
    updateText('picked-metrics', 'Route time and road distance unavailable');
    showStatus('Road service unavailable or no road connection. Dashed line is only a straight-line guide.', 'warning');
    console.info('Map-only routing could not complete:', err);
  } finally {
    clearTimeout(timeout);
    if (request === controller) request = null;
  }
}
function handleMapClick(event) {
  if (!enabled || !event?.lngLat) return;
  if (event.originalEvent?.target?.closest?.('.demai-click-marker, .routes-map-tools')) return;
  const point = [Number(event.lngLat.lng), Number(event.lngLat.lat)];
  if (!validPoint(point)) return;
  if (!from) {
    cancelRequest(); from = point; to = null; clearGeometryAndMarkers(); syncMarkers(); syncPanel();
    showStatus('Start selected. Click your destination on the map.');
    updateText('picked-metrics', 'Select a destination to calculate a road route');
  } else {
    to = point;
    void findRoute();
  }
}
function setActive(active) {
  enabled = !!active;
  document.body.classList.toggle('route-picker-active', enabled);
  $('planner-point-mode')?.setAttribute('aria-pressed', String(enabled));
  $('planner-db-mode')?.setAttribute('aria-pressed', String(!enabled));
  if ($('point-picker-panel')) $('point-picker-panel').hidden = !enabled;
  if (enabled) {
    if (typeof onPickMode === 'function') onPickMode();
    if (map) map.getCanvas().style.cursor = 'crosshair';
    syncMarkers();
    showStatus(from ? (to ? 'Click a new destination or reset the points.' : 'Click the destination on the map.') : 'Click your starting point on the map.');
  } else {
    cancelRequest(); clearGeometryAndMarkers();
    if (map) map.getCanvas().style.cursor = '';
    if (typeof onDatabaseMode === 'function') onDatabaseMode();
  }
}
export function initPointPicker({ onActivate = null, onDeactivate = null } = {}) {
  if (!$('planner-point-mode') || !$('planner-db-mode') || !$('point-picker-panel')) return;
  onPickMode = onActivate;
  onDatabaseMode = onDeactivate;
  $('planner-point-mode').addEventListener('click', () => setActive(true));
  $('planner-db-mode').addEventListener('click', () => setActive(false));
  $('picked-reset').addEventListener('click', () => {
    cancelRequest(); from = null; to = null; clearGeometryAndMarkers(); syncPanel();
    updateText('picked-metrics', 'Click two points anywhere on the map');
    showStatus('Click your starting point on the map.');
  });
  $('picked-swap').addEventListener('click', () => {
    if (!from || !to) return;
    [from, to] = [to, from];
    void findRoute();
  });
  syncPanel();
}
export function registerPointPickerMap(instance) {
  map = instance;
  if (!map || typeof map.on !== 'function') return;
  createLayers();
  map.on('click', handleMapClick);
  if (enabled) { map.getCanvas().style.cursor = 'crosshair'; syncMarkers(); }
}
