// Stations page (Assignment 8, Adilet).
// Public: lists every station with PM2.5 and its Low / Moderate / High category.
// Admin only: "Refresh air quality" button -> POST /stations/{id}/refresh-air-quality.

import { apiRequest, getToken } from "./api.js";

const $ = id => document.getElementById(id);

const state = {
    stations: [],
    isAdmin: false,
    refreshing: new Set() // ids of stations whose refresh request is running
};

const CATEGORY_LABEL = { low: "LOW", moderate: "MODERATE", high: "HIGH" };

const escapeHtml = value => String(value ?? "").replace(/[&<>"']/g, ch => (
    { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch]
));
const fmt = (value, decimals = 1) => Number.isFinite(Number(value)) ? Number(value).toFixed(decimals) : "—";

function message(text, type = "") {
    $("stations-feedback").textContent = text;
    $("stations-feedback").dataset.type = type;
}

function showAlert(title, text) {
    const box = $("stations-alert");
    box.innerHTML = `<strong>${escapeHtml(title)}</strong>${escapeHtml(text)}`;
    box.hidden = false;
}

function hideAlert() {
    $("stations-alert").hidden = true;
}

// ---------- rendering ----------

function renderSummary(loaded) {
    const count = category => state.stations.filter(s => s.air_quality === category).length;
    $("summary-total").textContent = loaded ? state.stations.length : "—";
    $("summary-low").textContent = loaded ? count("low") : "—";
    $("summary-moderate").textContent = loaded ? count("moderate") : "—";
    $("summary-high").textContent = loaded ? count("high") : "—";
}

function refreshButton(station) {
    if (!state.isAdmin) return "";
    const hasCoordinates = station.latitude != null && station.longitude != null;
    if (!hasCoordinates) {
        return `<button type="button" disabled title="Add latitude and longitude in the Admin page first">NO COORDINATES</button>`;
    }
    const busy = state.refreshing.has(station.id);
    return `<button type="button" data-action="refresh" data-id="${station.id}" ${busy ? "disabled" : ""}>
        ${busy ? "REFRESHING…" : "REFRESH AIR QUALITY ↻"}
    </button>`;
}

function renderCard(station) {
    const category = station.air_quality;
    const coordinates = station.latitude != null && station.longitude != null
        ? `${fmt(station.latitude, 4)}° N, ${fmt(station.longitude, 4)}° E`
        : "No coordinates";

    return `<article class="routes-record station-record aq-border-${escapeHtml(category)}">
        <div class="routes-record-top">
            <span>STATION / ${escapeHtml(String(station.id).padStart(3, "0"))}</span>
            <span class="aq-badge aq-${escapeHtml(category)}">${CATEGORY_LABEL[category] ?? escapeHtml(category)}</span>
        </div>
        <div class="routes-record-body">
            <h3>${escapeHtml(station.name)}</h3>
            <p>${escapeHtml(station.location)}</p>
            <div class="station-pm">${escapeHtml(fmt(station.pm25))}<small>µg/m³ PM2.5</small></div>
            <div class="station-meta"><span>◉ ${escapeHtml(coordinates)}</span></div>
        </div>
        ${state.isAdmin ? `<div class="routes-record-actions">${refreshButton(station)}</div>` : ""}
    </article>`;
}

function visibleStations() {
    const query = $("station-search").value.trim().toLowerCase();
    const category = $("station-filter").value;
    const sort = $("station-sort").value;

    const list = state.stations.filter(station => {
        const matchesText = [station.name, station.location].some(v => String(v).toLowerCase().includes(query));
        const matchesCategory = category === "all" || station.air_quality === category;
        return matchesText && matchesCategory;
    });

    list.sort((a, b) => {
        if (sort === "pm-asc") return a.pm25 - b.pm25;
        if (sort === "pm-desc") return b.pm25 - a.pm25;
        if (sort === "name") return a.name.localeCompare(b.name);
        return a.id - b.id;
    });
    return list;
}

function renderDirectory() {
    const list = visibleStations();
    $("station-cards").innerHTML = list.map(renderCard).join("");
    $("no-stations").hidden = list.length > 0 || state.stations.length === 0;
    if (state.stations.length === 0) {
        message("No stations in the database yet.", "info");
    } else {
        message(`${list.length} of ${state.stations.length} station${state.stations.length === 1 ? "" : "s"} displayed.`, "ok");
    }
}

// ---------- data ----------

async function loadStations() {
    message("Loading stations from the server...", "info");
    try {
        const data = await apiRequest("/stations");
        state.stations = Array.isArray(data) ? data : [];
        hideAlert();
        renderSummary(true);
        renderDirectory();
    } catch (error) {
        state.stations = [];
        renderSummary(false);
        $("station-cards").replaceChildren();
        $("no-stations").hidden = true;
        message("");
        showAlert("STATIONS COULD NOT BE LOADED", error.message);
    }
}

async function checkAdmin() {
    state.isAdmin = false;
    if (!getToken()) return;
    try {
        const response = await apiRequest("/routes/admin/status", { authRequired: true });
        state.isAdmin = response?.admin === true;
    } catch {
        state.isAdmin = false; // 401 / 403 -> regular visitor
    }
}

async function refreshAirQuality(stationId) {
    const station = state.stations.find(s => s.id === stationId);
    if (!station) return;
    const oldValue = station.pm25;

    state.refreshing.add(stationId);
    renderDirectory();
    message(`Requesting current PM2.5 for "${station.name}" from Open-Meteo...`, "info");

    try {
        await apiRequest(`/stations/${stationId}/refresh-air-quality`, { method: "POST", authRequired: true });

        // Read the station again to confirm the new value was stored in PostgreSQL.
        const saved = await apiRequest(`/stations/${stationId}`);
        state.stations = state.stations.map(s => (s.id === stationId ? saved : s));
        hideAlert();
        message(`"${saved.name}" updated: PM2.5 ${fmt(oldValue)} → ${fmt(saved.pm25)} µg/m³ (${CATEGORY_LABEL[saved.air_quality]}). Saved in the database.`, "ok");
    } catch (error) {
        showAlert(
            "AIR-QUALITY REFRESH FAILED",
            `${error.message}. The stored PM2.5 value (${fmt(oldValue)} µg/m³) was not changed.`
        );
        message("");
    } finally {
        state.refreshing.delete(stationId);
        renderSummary(true);
        renderDirectory();
    }
}

// ---------- events ----------

$("station-search").addEventListener("input", renderDirectory);
$("station-filter").addEventListener("change", renderDirectory);
$("station-sort").addEventListener("change", renderDirectory);
$("reload-stations").addEventListener("click", loadStations);
$("station-cards").addEventListener("click", event => {
    const button = event.target.closest("button[data-action='refresh']");
    if (button) refreshAirQuality(Number(button.dataset.id));
});

await checkAdmin();
await loadStations();
