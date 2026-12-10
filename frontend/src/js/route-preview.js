/*
 * DemAI map preview (frontend-only extension).
 * IMPORTANT: road geometry from OSRM is a geographic illustration.
 * It is NOT geometry stored for the fastest/cleanest PostgreSQL route records.
 * The route comparison remains calculated by DemAI's FastAPI backend.
 */

let map = null;
let requestId = 0;
let requestController = null;
let pendingPreview = null;

// Approximate landmarks for the demo. [longitude, latitude] as MapLibre expects.
// "Medeu" is treated as a representative point in Medeu district, NOT the rink.
const KNOWN_PLACES = new Map([
    ["medeu", [76.951, 43.235]],
    ["medeu district", [76.951, 43.235]],
    ["center", [76.920, 43.243]],
    ["city center", [76.920, 43.243]],
    ["central almaty", [76.920, 43.243]],
    ["almaty central station", [76.920, 43.243]],
    ["al farabi", [76.922, 43.224]],
    ["al farabi almaty", [76.922, 43.224]],
    ["al farabi station", [76.922, 43.224]],
    ["sdu university", [76.669, 43.207]],
    ["sdu university station", [76.669, 43.207]],
    ["kaskelen", [76.669, 43.207]],
    ["auezov", [76.876, 43.235]],
    ["auezov district", [76.876, 43.235]]
]);

function normalize(text) {
    return String(text ?? "")
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .toLowerCase()
        .replace(/[^\p{L}\p{N}]+/gu, " ")
        .trim();
}

function placeCoordinates(label, stations = []) {
    const key = normalize(label);

    // Use station coordinates for an exact station name match, if available.
    // A station linked to a route is not automatically the route's start/end.
    const station = stations.find(item => normalize(item.name) === key);
    if (station && Number.isFinite(Number(station.longitude))
            && Number.isFinite(Number(station.latitude))
            && station.longitude != null && station.latitude != null) {
        return [Number(station.longitude), Number(station.latitude)];
    }

    return KNOWN_PLACES.get(key) || null;
}

function setStatus(text) {
    for (const id of ["route-preview-status", "route-preview-live"]) {
        const label = document.getElementById(id);
        if (label) label.textContent = text;
    }
}

const EMPTY_LINE = {
    type: "Feature",
    properties: {},
    geometry: { type: "LineString", coordinates: [] }
};

function ensureLayers() {
    // A map can be visually ready while tile fetching makes isStyleLoaded() false.
    // After MapLibre's load event, adding a GeoJSON source is safe.
    if (!map) return false;

    try {
    if (!map.getSource("demai-preview")) {
        map.addSource("demai-preview", {
            type: "geojson",
            data: EMPTY_LINE
        });
    }

    if (!map.getLayer("demai-preview-glow")) {
        map.addLayer({
            id: "demai-preview-glow",
            type: "line",
            source: "demai-preview",
            layout: { "line-cap": "round", "line-join": "round" },
            paint: {
                "line-color": "#4ce8ed",
                "line-width": 15,
                "line-blur": 9,
                "line-opacity": 0.65
            }
        });
    }

    if (!map.getLayer("demai-preview-line")) {
        map.addLayer({
            id: "demai-preview-line",
            type: "line",
            source: "demai-preview",
            layout: { "line-cap": "round", "line-join": "round" },
            paint: {
                "line-color": "#73f9d8",
                "line-width": 5,
                "line-opacity": 0.98
            }
        });
    }

    return true;
    } catch (error) {
        console.warn("Could not initialize road-preview layers:", error);
        return false;
    }
}

export function registerRoadPreviewMap(mapInstance) {
    map = mapInstance;
    ensureLayers();
    if (pendingPreview) {
        const {start, end, stations} = pendingPreview;
        pendingPreview = null;
        void showRoadPreview(start, end, stations);
    }
}

export function clearRoadPreview() {
    requestId += 1;
    requestController?.abort();
    requestController = null;
    pendingPreview = null;
    if (ensureLayers()) map.getSource("demai-preview").setData(EMPTY_LINE);
    setStatus("ROAD PREVIEW / SELECT A ROUTE");
}

function showLine(coords, mode) {
    if (!ensureLayers() || coords.length < 2) {
        setStatus("ROAD PREVIEW / MAP UNAVAILABLE");
        return;
    }

    map.getSource("demai-preview").setData({
        type: "Feature",
        properties: { mode },
        geometry: { type: "LineString", coordinates: coords }
    });

    map.setPaintProperty("demai-preview-line", "line-dasharray",
        mode === "straight" ? [1.2, 1.2] : [1, 0.01]);

    const bounds = new window.maplibregl.LngLatBounds(coords[0], coords[0]);
    for (const point of coords) bounds.extend(point);

    const reduceMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    map.fitBounds(bounds, {
        padding: 64,
        maxZoom: 14.6,
        pitch: 40,
        duration: reduceMotion ? 0 : 950
    });
}

export async function showRoadPreview(start, end, stations = []) {
    const from = placeCoordinates(start, stations);
    const to = placeCoordinates(end, stations);
    const currentId = ++requestId;

    requestController?.abort();
    requestController = null;

    if (!from || !to) {
        setStatus("NO COORDINATES FOR ROAD PREVIEW");
        return;
    }

    if (!map) {
        pendingPreview = { start, end, stations };
        setStatus("WAITING FOR MAP TO LOAD…");
        return;
    }

    // Show an explicitly illustrative guide immediately, even without internet.
    // If OSRM succeeds, it is replaced by road-following geometry.
    showLine([from, to], "straight");
    setStatus("REQUESTING ROAD GEOMETRY / SHOWING GUIDE…");
    const controller = new AbortController();
    requestController = controller;
    const timeout = setTimeout(() => controller.abort(), 9000);

    try {
        const url = `https://router.project-osrm.org/route/v1/driving/` +
            `${from.join(",")};${to.join(",")}?overview=full&geometries=geojson`;

        const response = await fetch(url, { signal: controller.signal });
        if (!response.ok) throw new Error(`OSRM returned ${response.status}`);

        const data = await response.json();
        const coords = data.code === "Ok" ? data.routes?.[0]?.geometry?.coordinates : null;
        if (!Array.isArray(coords) || coords.length < 2) {
            throw new Error("OSRM did not return road geometry");
        }

        if (currentId !== requestId) return;
        showLine(coords, "road");
        setStatus("APPROXIMATE ROAD PREVIEW / NOT DB ROUTE GEOMETRY");
    } catch (error) {
        if (currentId !== requestId) return;
        console.info("OSRM preview unavailable; displaying a straight-line guide:", error);
        showLine([from, to], "straight");
        setStatus("STRAIGHT-LINE GUIDE / ROAD SERVICE UNAVAILABLE");
    } finally {
        clearTimeout(timeout);
        if (requestController === controller) requestController = null;
    }
}
