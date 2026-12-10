import { apiRequest, getToken } from "./api.js";
import { registerWorkspaceMap, showWorkspaceRoutes, clearWorkspaceRoutes } from "./workspace-dual-preview.js?v=3";
import { registerPointPickerMap, initPointPicker } from "./map-point-picker.js?v=5";
import { registerRoadPreviewMap, clearRoadPreview, showRoadPreview } from "./route-preview.js?v=20261206-2";

const $ = id => document.getElementById(id);
const state = { routes: [], stations: [], exposures: new Map(), isAdmin: false, selectedSaveId: null, map: null, markers: [], mapReady: false };
const fmt = (value, decimals = 0) => Number.isFinite(Number(value)) ? Number(value).toFixed(decimals) : "—";
const escapeHtml = value => String(value ?? "").replace(/[&<>"']/g, ch => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch]));

function message(id, text, type = "") {
    const target = $(id);
    target.textContent = text;
    target.dataset.type = type;
}

function stationFor(route) {
    return state.stations.find(station => station.id === route.station_id);
}

function exposureFor(route) {
    return state.exposures.get(route.id) ?? null;
}

function renderSummary(routesOK, stationsOK) {
    $("summary-route-count").textContent = routesOK ? state.routes.length : "—";
    $("summary-station-count").textContent = stationsOK ? state.stations.length : "—";
    const durations = state.routes.map(route => route.duration_min).filter(value => Number.isFinite(value));
    $("summary-fastest").textContent = durations.length ? Math.min(...durations) + " MIN" : "—";
    $("summary-status").textContent = routesOK && stationsOK ? "ONLINE" : routesOK || stationsOK ? "PARTIAL" : "OFFLINE";
    $("summary-status").dataset.ok = routesOK && stationsOK ? "true" : "false";
}

function uniqueStarts() {
    const seen = new Set();
    return state.routes.map(route => route.start).filter(start => {
        const key = start.trim().toLowerCase();
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
    }).sort((a, b) => a.localeCompare(b));
}

function fillSelect(select, values, placeholder, desired = "") {
    select.replaceChildren();
    const empty = new Option(placeholder, "");
    select.add(empty);
    values.forEach(value => select.add(new Option(value, value)));
    if (values.includes(desired)) select.value = desired;
}

function fillDestinations(desired = "") {
    const start = $("compare-start").value;
    const ends = [...new Set(state.routes.filter(route => route.start.toLowerCase() === start.toLowerCase()).map(route => route.end))].sort();
    fillSelect($("compare-end"), ends, start ? "Select destination" : "Choose start first", desired);
}

function fillComparisonSelectors() {
    const previousStart = $("compare-start").value;
    const previousEnd = $("compare-end").value;
    fillSelect($("compare-start"), uniqueStarts(), "Select starting point", previousStart);
    fillDestinations(previousEnd);
}

function fillAdminStations() {
    const select = $("admin-station");
    const desired = select.value;
    select.replaceChildren(new Option("Select monitoring station", ""));
    state.stations.forEach(station => select.add(new Option(`${station.name} (#${station.id})`, String(station.id))));
    select.value = desired;
}

function renderCard(route) {
    const station = stationFor(route);
    const exposure = exposureFor(route);
    const score = exposure?.exposure_score;
    return `<article class="routes-record">
        <div class="routes-record-top"><span>ROUTE / ${escapeHtml(String(route.id).padStart(3, "0"))}</span><span class="routes-record-indicator">● DATABASE</span></div>
        <div class="routes-record-body">
            <h3>${escapeHtml(route.start)} <span>→</span> ${escapeHtml(route.end)}</h3>
            <p>${station ? `AIR STATION / ${escapeHtml(station.name)}` : `STATION ID / ${escapeHtml(route.station_id)}`}</p>
            <div class="routes-record-metrics"><div><small>DURATION</small><strong>${escapeHtml(fmt(route.duration_min))} <em>MIN</em></strong></div><div><small>DISTANCE</small><strong>${escapeHtml(fmt(route.distance_km, 1))} <em>KM</em></strong></div><div><small>EXPOSURE INDEX</small><strong>${score == null ? "—" : escapeHtml(fmt(score, 1))}</strong></div></div>
        </div>
        <div class="routes-record-actions"><button type="button" data-action="compare" data-id="${route.id}">COMPARE ↗</button><button type="button" data-action="save" data-id="${route.id}" data-preference="fastest">SAVE ☆</button>${state.isAdmin ? `<button type="button" data-action="edit" data-id="${route.id}">EDIT</button><button type="button" class="routes-danger" data-action="delete" data-id="${route.id}">DELETE</button>` : ""}</div>
    </article>`;
}

function renderDirectory() {
    const query = $("route-search").value.trim().toLowerCase();
    const sort = $("route-sort").value;
    let records = state.routes.filter(route => {
        const station = stationFor(route);
        return [route.start, route.end, station?.name].some(value => String(value ?? "").toLowerCase().includes(query));
    });
    records.sort((a, b) => {
        if (sort === "duration") return a.duration_min - b.duration_min;
        if (sort === "distance") return a.distance_km - b.distance_km;
        if (sort === "exposure") return (exposureFor(a)?.exposure_score ?? Infinity) - (exposureFor(b)?.exposure_score ?? Infinity);
        return a.id - b.id;
    });
    $("route-cards").innerHTML = records.map(renderCard).join("");
    $("no-routes").hidden = records.length > 0;
    if (records.length) message("directory-feedback", `${records.length} route${records.length === 1 ? "" : "s"} displayed · Scores use the monitoring station associated with each route.`, "ok");
    else message("directory-feedback", "No matching route records.", "info");
}

function resultCard(route, kind) {
    const fastest = kind === "fastest";
    return `<article class="routes-result-card ${fastest ? "routes-result-cyan" : "routes-result-green"}">
        <div class="routes-result-top"><span>${fastest ? "⚡ FASTEST ROUTE" : "✳ CLEANEST ROUTE"}</span><span>ROUTE #${escapeHtml(route.id)}</span></div>
        <h3>${escapeHtml(route.start)} <span>→</span> ${escapeHtml(route.end)}</h3>
        <div class="routes-result-big">${escapeHtml(fmt(route.duration_min))} <small>MIN</small></div>
        <div class="routes-result-meta"><div><span>DISTANCE</span><strong>${escapeHtml(fmt(route.distance_km, 1))} KM</strong></div><div><span>STATION PM2.5</span><strong>${escapeHtml(fmt(route.pm25, 1))} µg/m³</strong></div><div><span>EXPOSURE INDEX</span><strong>${escapeHtml(fmt(route.exposure_score, 1))}</strong></div></div>
        <button type="button" class="routes-result-save" data-action="save" data-id="${route.id}" data-preference="${kind}">SAVE THIS ROUTE ↗</button>
    </article>`;
}

async function compareRoutes() {
    const start = $("compare-start").value;
    const end = $("compare-end").value;
    if (!start || !end) {
        message("comparison-feedback", "Choose a start and destination.", "error");
        return;
    }
    const button = $("compare-submit");
    button.disabled = true;
    message("comparison-feedback", "Comparing actual routes from PostgreSQL...", "info");
    clearRoadPreview();
    if (document.body.classList.contains("workspace-v2")) clearWorkspaceRoutes();
    try {
        const result = await apiRequest(`/routes/compare?start=${encodeURIComponent(start)}&end=${encodeURIComponent(end)}`);
        $("comparison-results").innerHTML = resultCard(result.fastest, "fastest") + resultCard(result.cleanest, "cleanest");
        $("comparison-subtitle").textContent = `${result.total_routes} route${result.total_routes === 1 ? "" : "s"} between ${result.start} and ${result.end}. ${result.fastest.id === result.cleanest.id ? "The same route is both fastest and cleanest." : "Both options are calculated by the backend."}`;
        $("comparison-results-section").hidden = false;
        message("comparison-feedback", "Comparison complete. Results use real backend data.", "ok");
        // Display one illustrative road preview; do not equate its geometry with either database route.
        if (document.body.classList.contains("workspace-v2")) {
            void showWorkspaceRoutes(start, end, state.stations)
                .catch(error => console.warn("Dual route previews unavailable:", error));
        } else {
            void showRoadPreview(start, end, state.stations)
                .catch(error => console.warn("Road preview unavailable:", error));
        }
        $("comparison-results-section").scrollIntoView({ behavior: "smooth", block: "start" });
    } catch (error) {
        $("comparison-results-section").hidden = true;
        message("comparison-feedback", error.message, "error");
    } finally {
        button.disabled = false;
    }
}

function openSaveDialog(routeId, preference) {
    if (!getToken()) {
        message("directory-feedback", "Please log in first to save routes. Use ACCOUNT in the navigation bar.", "error");
        message("comparison-feedback", "Please log in first to save routes.", "error");
        return;
    }
    const route = state.routes.find(item => item.id === routeId);
    if (!route) return;
    state.selectedSaveId = routeId;
    $("save-dialog-description").textContent = `${route.start} → ${route.end}`;
    $("save-label").value = `${route.start} to ${route.end}`.slice(0, 100);
    $("save-preference").value = preference;
    message("save-feedback", "");
    $("save-dialog").showModal();
}

async function saveRoute(event) {
    event.preventDefault();
    if (!getToken()) {
        message("save-feedback", "Please log in before saving.", "error");
        return;
    }
    const label = $("save-label").value.trim();
    if (!label || !state.selectedSaveId) return;
    const button = $("save-route-form").querySelector('button[type="submit"]');
    button.disabled = true;
    try {
        await apiRequest("/saved-routes", {
            method: "POST",
            authRequired: true,
            body: { route_id: state.selectedSaveId, label, preference: $("save-preference").value }
        });
        $("save-dialog").close();
        message("directory-feedback", "Route saved to your account successfully.", "ok");
        message("comparison-feedback", "Route saved to your account successfully.", "ok");
    } catch (error) {
        message("save-feedback", error.message, "error");
    } finally {
        button.disabled = false;
    }
}

async function checkAdminAccess() {
    state.isAdmin = false;
    $("route-admin").hidden = true;
    if (!getToken()) return;
    try {
        const response = await apiRequest("/routes/admin/status", { authRequired: true });
        state.isAdmin = response?.admin === true;
    } catch {
        state.isAdmin = false;
    }
    $("route-admin").hidden = !state.isAdmin;
    renderDirectory();
}

function clearAdminForm() {
    $("route-admin-form").reset();
    $("edit-route-id").value = "";
    $("admin-form-title").textContent = "CREATE A ROUTE";
    $("admin-save-button").innerHTML = "CREATE ROUTE <span>↗</span>";
    $("cancel-route-edit").hidden = true;
}

function editRoute(routeId) {
    if (!state.isAdmin) return;
    const route = state.routes.find(item => item.id === routeId);
    if (!route) return;
    $("edit-route-id").value = route.id;
    $("admin-start").value = route.start;
    $("admin-end").value = route.end;
    $("admin-distance").value = route.distance_km;
    $("admin-duration").value = route.duration_min;
    $("admin-station").value = String(route.station_id);
    $("admin-form-title").textContent = `EDIT ROUTE #${route.id}`;
    $("admin-save-button").innerHTML = "UPDATE ROUTE <span>↗</span>";
    $("cancel-route-edit").hidden = false;
    message("admin-feedback", `Editing route #${route.id}.`, "info");
    $("route-admin").scrollIntoView({ behavior: "smooth", block: "start" });
}

async function submitAdminForm(event) {
    event.preventDefault();
    if (!state.isAdmin) return;
    const id = $("edit-route-id").value;
    const payload = {
        start: $("admin-start").value.trim(),
        end: $("admin-end").value.trim(),
        distance_km: Number($("admin-distance").value),
        duration_min: Number($("admin-duration").value),
        station_id: Number($("admin-station").value)
    };
    if (!payload.start || !payload.end || payload.start.toLowerCase() === payload.end.toLowerCase() || !Number.isFinite(payload.distance_km) || payload.distance_km <= 0 || !Number.isInteger(payload.duration_min) || payload.duration_min <= 0 || !Number.isInteger(payload.station_id) || payload.station_id <= 0) {
        message("admin-feedback", "Check all fields. Locations must differ; distance and duration must be positive.", "error");
        return;
    }
    const button = $("admin-save-button");
    button.disabled = true;
    try {
        await apiRequest(id ? `/routes/${id}` : "/routes", { method: id ? "PATCH" : "POST", authRequired: true, body: payload });
        clearAdminForm();
        await refreshData();
        message("admin-feedback", id ? "Route updated successfully." : "Route created successfully.", "ok");
    } catch (error) {
        message("admin-feedback", error.message, "error");
    } finally {
        button.disabled = false;
    }
}

async function deleteRoute(routeId) {
    if (!state.isAdmin) return;
    if (!confirm(`Delete route #${routeId}? This cannot be undone.`)) return;
    try {
        await apiRequest(`/routes/${routeId}`, { method: "DELETE", authRequired: true });
        clearAdminForm();
        await refreshData();
        message("admin-feedback", `Route #${routeId} deleted.`, "ok");
    } catch (error) {
        message("directory-feedback", error.message, "error");
    }
}

function onRouteAction(event) {
    const button = event.target.closest("button[data-action]");
    if (!button) return;
    const id = Number(button.dataset.id);
    if (button.dataset.action === "compare") {
        const route = state.routes.find(item => item.id === id);
        if (!route) return;
        $("compare-start").value = route.start;
        fillDestinations(route.end);
        compareRoutes();
    }
    if (button.dataset.action === "save") openSaveDialog(id, button.dataset.preference || "fastest");
    if (button.dataset.action === "edit") editRoute(id);
    if (button.dataset.action === "delete") deleteRoute(id);
}

function updateMapMarkers() {
    if (!state.mapReady || !window.maplibregl) return;
    state.markers.forEach(marker => marker.remove());
    state.markers = [];
    state.stations.forEach(station => {
        if (station.latitude == null || station.longitude == null) return;
        const lat = Number(station.latitude);
        const lon = Number(station.longitude);
        if (!Number.isFinite(lat) || !Number.isFinite(lon)) return;
        const pin = document.createElement("button");
        pin.type = "button";
        pin.className = "routes-station-pin";
        pin.setAttribute("aria-label", `Station ${station.name}`);
        const content = document.createElement("div");
        const name = document.createElement("strong");
        name.textContent = station.name;
        const air = document.createElement("p");
        air.textContent = `PM2.5: ${fmt(station.pm25, 1)} µg/m³`;
        content.append(name, air);
        const marker = new window.maplibregl.Marker({ element: pin }).setLngLat([lon, lat]).setPopup(new window.maplibregl.Popup({ offset: 20 }).setDOMContent(content)).addTo(state.map);
        state.markers.push(marker);
    });
}

function initializeMap() {
    if (!window.maplibregl) {
        $("routes-map-message").textContent = "Map library unavailable. Route comparisons still work.";
        $("routes-map-status").textContent = "MAP OFFLINE";
        return;
    }
    try {
        state.map = new window.maplibregl.Map({
            container: "routes-map",
            style: "https://tiles.openfreemap.org/styles/dark",
            center: [76.926, 43.242],
            zoom: 13.4,
            pitch: 58,
            bearing: -24,
            antialias: true
        });
        state.map.on("load", () => {
            try {
                state.map.addSource("routes-buildings-source", { type: "vector", url: "https://tiles.openfreemap.org/planet" });
                state.map.addLayer({
                    id: "routes-3d-buildings",
                    source: "routes-buildings-source",
                    "source-layer": "building",
                    type: "fill-extrusion",
                    minzoom: 13,
                    paint: {
                        "fill-extrusion-color": "#236559",
                        "fill-extrusion-opacity": 0.87,
                        "fill-extrusion-height": ["interpolate", ["linear"], ["zoom"], 13, 0, 15, ["coalesce", ["get", "render_height"], 12]],
                        "fill-extrusion-base": ["coalesce", ["get", "render_min_height"], 0]
                    }
                });
            } catch (error) {
                console.warn("3D building overlay unavailable:", error);
            }
            state.mapReady = true;
            registerRoadPreviewMap(state.map);
            if (document.body.classList.contains("workspace-v2")) registerWorkspaceMap(state.map);
            if (document.body.classList.contains("workspace-v2")) registerPointPickerMap(state.map);
            $("routes-map-message").hidden = true;
            $("routes-map-status").textContent = "CITY MAP READY";
            updateMapMarkers();
        });
        state.map.on("error", event => console.warn("Map warning:", event.error));
    } catch (error) {
        $("routes-map-status").textContent = "MAP UNAVAILABLE";
        $("routes-map-message").textContent = "3D map could not start. You can still compare routes.";
    }
}

async function refreshData() {
    message("directory-feedback", "Fetching routes and pollution estimates...", "info");
    const [routeResult, stationResult] = await Promise.allSettled([apiRequest("/routes"), apiRequest("/stations")]);
    const routesOK = routeResult.status === "fulfilled" && Array.isArray(routeResult.value);
    const stationsOK = stationResult.status === "fulfilled" && Array.isArray(stationResult.value);
    state.routes = routesOK ? routeResult.value : [];
    state.stations = stationsOK ? stationResult.value : [];
    state.exposures.clear();
    fillComparisonSelectors();
    fillAdminStations();
    renderSummary(routesOK, stationsOK);
    updateMapMarkers();
    if (!routesOK) {
        $("route-cards").replaceChildren();
        $("no-routes").hidden = true;
        message("directory-feedback", `Routes failed to load: ${routeResult.reason?.message || "unexpected response"}`, "error");
        return;
    }
    await Promise.all(state.routes.map(async route => {
        try {
            const result = await apiRequest(`/routes/${route.id}/exposure`);
            state.exposures.set(route.id, result);
        } catch {
            state.exposures.set(route.id, null);
        }
    }));
    renderDirectory();
    if (!stationsOK) message("directory-feedback", "Routes loaded, but monitoring stations are unavailable. Check GET /stations.", "error");
}

function wireEvents() {
    $("compare-start").addEventListener("change", () => fillDestinations());
    $("comparison-form").addEventListener("submit", event => { event.preventDefault(); compareRoutes(); });
    $("route-search").addEventListener("input", renderDirectory);
    $("route-sort").addEventListener("change", renderDirectory);
    $("refresh-routes").addEventListener("click", refreshData);
    $("route-cards").addEventListener("click", onRouteAction);
    $("comparison-results").addEventListener("click", onRouteAction);
    $("save-route-form").addEventListener("submit", saveRoute);
    $("close-save-dialog").addEventListener("click", () => $("save-dialog").close());
    $("route-admin-form").addEventListener("submit", submitAdminForm);
    $("cancel-route-edit").addEventListener("click", clearAdminForm);
    $("routes-zoom-in").addEventListener("click", () => state.map?.zoomIn());
    $("routes-zoom-out").addEventListener("click", () => state.map?.zoomOut());
    $("routes-camera-reset").addEventListener("click", () => state.map?.flyTo({ center: [76.926, 43.242], zoom: 13.4, pitch: 58, bearing: -24 }));
}

wireEvents();
if (document.body.classList.contains("workspace-v2")) {
    initPointPicker({
        onActivate: () => clearWorkspaceRoutes(),
        onDeactivate: () => {
            clearWorkspaceRoutes();
            if (!$("comparison-results-section").hidden && $("compare-start").value && $("compare-end").value) {
                void showWorkspaceRoutes($("compare-start").value, $("compare-end").value, state.stations)
                    .catch(error => console.warn("Could not restore stored-route previews:", error));
            }
        }
    });
}

initializeMap();
await refreshData();
await checkAdminAccess();
