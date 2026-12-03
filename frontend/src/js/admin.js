// Admin page for stations (Assignment 8, Adilet).
// Every write request needs an admin JWT; the backend checks it with require_admin.
//   POST   /stations                               create
//   PATCH  /stations/{id}                          update
//   DELETE /stations/{id}                          delete (409 if a route uses it)
//   POST   /stations/{id}/refresh-air-quality      PM2.5 from Open-Meteo

import { apiRequest, getToken } from "./api.js";

const $ = id => document.getElementById(id);

const state = {
    stations: [],
    busy: new Set() // ids of stations with a request in progress
};

const CATEGORY_LABEL = { low: "LOW", moderate: "MODERATE", high: "HIGH" };

const escapeHtml = value => String(value ?? "").replace(/[&<>"']/g, ch => (
    { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch]
));
const fmt = (value, decimals = 1) => Number.isFinite(Number(value)) ? Number(value).toFixed(decimals) : "—";
const hasCoordinates = s => s.latitude != null && s.longitude != null;

function feedback(id, text, type = "") {
    $(id).textContent = text;
    $(id).dataset.type = type;
}

function showAlert(title, text) {
    $("admin-alert").innerHTML = `<strong>${escapeHtml(title)}</strong>${escapeHtml(text)}`;
    $("admin-alert").hidden = false;
}

function hideAlert() {
    $("admin-alert").hidden = true;
}

// ---------- access check ----------

function showLocked(overline, title, text) {
    $("locked-overline").textContent = overline;
    $("locked-title").textContent = title;
    $("locked-text").textContent = text;
    $("locked-login").hidden = false;
    $("admin-locked").hidden = false;
    $("admin-panel").hidden = true;
}

async function checkAdmin() {
    if (!getToken()) {
        showLocked("RESTRICTED ACCESS", "LOG IN FIRST.", "This page is only available to administrators. Log in with an admin account.");
        return false;
    }
    try {
        const response = await apiRequest("/routes/admin/status", { authRequired: true });
        if (response?.admin !== true) throw new Error("Administrator privileges required");
    } catch (error) {
        showLocked("ACCESS DENIED", "ADMINS ONLY.", `${error.message}. Log in with an administrator account.`);
        return false;
    }
    $("admin-locked").hidden = true;
    $("admin-panel").hidden = false;
    return true;
}

// ---------- table ----------

function rowHtml(station) {
    const busy = state.busy.has(station.id);
    const coordinates = hasCoordinates(station)
        ? `${fmt(station.latitude, 4)}, ${fmt(station.longitude, 4)}`
        : `<span class="routes-subtle">not set</span>`;
    const refreshTitle = hasCoordinates(station) ? "Get current PM2.5 from Open-Meteo" : "Set latitude and longitude first";

    return `<tr data-row="${station.id}">
        <td class="num">${escapeHtml(station.id)}</td>
        <td>${escapeHtml(station.name)}</td>
        <td>${escapeHtml(station.location)}</td>
        <td class="num">${escapeHtml(fmt(station.pm25))}</td>
        <td><span class="aq-badge aq-${escapeHtml(station.air_quality)}">${CATEGORY_LABEL[station.air_quality] ?? escapeHtml(station.air_quality)}</span></td>
        <td class="num">${coordinates}</td>
        <td>
            <div class="admin-row-actions">
                <button type="button" data-action="refresh" data-id="${station.id}" title="${refreshTitle}" ${busy || !hasCoordinates(station) ? "disabled" : ""}>REFRESH AQ ↻</button>
                <button type="button" data-action="edit" data-id="${station.id}" ${busy ? "disabled" : ""}>EDIT</button>
                <button type="button" class="routes-danger" data-action="delete" data-id="${station.id}" ${busy ? "disabled" : ""}>DELETE</button>
            </div>
            <span class="admin-row-status" id="row-status-${station.id}"></span>
        </td>
    </tr>`;
}

function renderTable() {
    if (state.stations.length === 0) {
        $("stations-body").innerHTML = `<tr><td colspan="7" class="routes-subtle">No stations yet. Create one with the form above.</td></tr>`;
        return;
    }
    $("stations-body").innerHTML = state.stations.map(rowHtml).join("");
}

function rowStatus(stationId, text, type = "") {
    const el = $(`row-status-${stationId}`);
    if (!el) return;
    el.textContent = text;
    el.dataset.type = type;
}

async function loadStations() {
    feedback("table-feedback", "Loading stations...", "info");
    try {
        const data = await apiRequest("/stations");
        state.stations = Array.isArray(data) ? data : [];
        hideAlert();
        renderTable();
        feedback("table-feedback", `${state.stations.length} station${state.stations.length === 1 ? "" : "s"} in the database.`, "ok");
    } catch (error) {
        state.stations = [];
        renderTable();
        feedback("table-feedback", "");
        showAlert("STATIONS COULD NOT BE LOADED", error.message);
    }
}

// ---------- form: create / update ----------

function resetForm() {
    $("station-form").reset();
    $("edit-station-id").value = "";
    $("station-form-title").textContent = "CREATE A STATION";
    $("station-submit").innerHTML = "CREATE STATION <span>↗</span>";
    $("cancel-edit").hidden = true;
}

function startEdit(stationId) {
    const station = state.stations.find(s => s.id === stationId);
    if (!station) return;
    $("edit-station-id").value = station.id;
    $("station-name").value = station.name;
    $("station-location").value = station.location;
    $("station-pm25").value = station.pm25;
    $("station-latitude").value = station.latitude ?? "";
    $("station-longitude").value = station.longitude ?? "";
    $("station-form-title").textContent = `EDIT STATION #${station.id}`;
    $("station-submit").innerHTML = "UPDATE STATION <span>↗</span>";
    $("cancel-edit").hidden = false;
    feedback("form-feedback", `Editing station #${station.id}.`, "info");
    $("station-form").scrollIntoView({ behavior: "smooth", block: "start" });
}

// Reads the form and returns { payload } or { error }. Mirrors the backend rules
// so the user sees a clear message before the request is even sent.
function readForm(editing) {
    const name = $("station-name").value.trim();
    const location = $("station-location").value.trim();
    const pmText = $("station-pm25").value.trim();
    const latText = $("station-latitude").value.trim();
    const lonText = $("station-longitude").value.trim();

    if (!name || !location) return { error: "Name and location are required." };
    if (pmText === "") return { error: "PM2.5 is required." };

    const pm25 = Number(pmText);
    if (!Number.isFinite(pm25) || pm25 < 0) return { error: "PM2.5 must be a number ≥ 0." };

    const payload = { name, location, pm25 };

    if ((latText === "") !== (lonText === "")) {
        return { error: "Latitude and longitude must be provided together." };
    }
    if (latText !== "") {
        const latitude = Number(latText);
        const longitude = Number(lonText);
        if (!Number.isFinite(latitude) || latitude < -90 || latitude > 90) return { error: "Latitude must be between -90 and 90." };
        if (!Number.isFinite(longitude) || longitude < -180 || longitude > 180) return { error: "Longitude must be between -180 and 180." };
        payload.latitude = latitude;
        payload.longitude = longitude;
    } else if (editing && hasCoordinates(editing)) {
        // The API does not accept null for coordinates, so they cannot be removed.
        return { error: "Coordinates cannot be removed once set. Enter new values instead." };
    }

    return { payload };
}

async function submitForm(event) {
    event.preventDefault();
    const id = Number($("edit-station-id").value) || null;
    const editing = id ? state.stations.find(s => s.id === id) : null;

    const { payload, error } = readForm(editing);
    if (error) {
        feedback("form-feedback", error, "error");
        return;
    }

    const button = $("station-submit");
    button.disabled = true;
    try {
        const saved = await apiRequest(id ? `/stations/${id}` : "/stations", {
            method: id ? "PATCH" : "POST",
            authRequired: true,
            body: payload
        });
        resetForm();
        await loadStations();
        feedback("form-feedback", id
            ? `Station #${saved.id} updated.`
            : `Station #${saved.id} "${saved.name}" created.`, "ok");
    } catch (err) {
        feedback("form-feedback", err.message, "error");
    } finally {
        button.disabled = false;
    }
}

// ---------- delete ----------

async function deleteStation(stationId) {
    const station = state.stations.find(s => s.id === stationId);
    if (!station) return;
    if (!confirm(`Delete station #${station.id} "${station.name}"? This cannot be undone.`)) return;

    state.busy.add(stationId);
    renderTable();
    try {
        await apiRequest(`/stations/${stationId}`, { method: "DELETE", authRequired: true });
        state.busy.delete(stationId);
        if (Number($("edit-station-id").value) === stationId) resetForm();
        await loadStations();
        feedback("table-feedback", `Station #${stationId} deleted.`, "ok");
    } catch (error) {
        // 409 here means a route still uses this station.
        state.busy.delete(stationId);
        renderTable();
        rowStatus(stationId, error.message, "error");
    }
}

// ---------- refresh air quality ----------

async function refreshAirQuality(stationId) {
    const station = state.stations.find(s => s.id === stationId);
    if (!station) return;
    const oldPm = station.pm25;

    state.busy.add(stationId);
    renderTable();
    rowStatus(stationId, "Asking Open-Meteo...", "");

    try {
        await apiRequest(`/stations/${stationId}/refresh-air-quality`, { method: "POST", authRequired: true });

        // Read it back with a separate GET to prove the value is stored in PostgreSQL.
        const stored = await apiRequest(`/stations/${stationId}`);
        state.stations = state.stations.map(s => (s.id === stationId ? stored : s));
        state.busy.delete(stationId);
        hideAlert();
        renderTable();
        rowStatus(stationId, `PM2.5 ${fmt(oldPm)} → ${fmt(stored.pm25)} · saved in DB ✓`, "ok");
    } catch (error) {
        state.busy.delete(stationId);
        renderTable();
        rowStatus(stationId, "Refresh failed — old value kept.", "error");
        showAlert(
            "EXTERNAL AIR-QUALITY API ERROR",
            `${error.message}. Station "${station.name}" keeps its stored PM2.5 of ${fmt(oldPm)} µg/m³.`
        );
    }
}

// ---------- events ----------

$("station-form").addEventListener("submit", submitForm);
$("cancel-edit").addEventListener("click", () => { resetForm(); feedback("form-feedback", ""); });
$("reload-stations").addEventListener("click", loadStations);
$("stations-body").addEventListener("click", event => {
    const button = event.target.closest("button[data-action]");
    if (!button || button.disabled) return;
    const id = Number(button.dataset.id);
    if (button.dataset.action === "edit") startEdit(id);
    if (button.dataset.action === "delete") deleteStation(id);
    if (button.dataset.action === "refresh") refreshAirQuality(id);
});

if (await checkAdmin()) {
    await loadStations();
}
