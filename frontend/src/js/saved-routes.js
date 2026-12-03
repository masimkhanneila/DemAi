import { ApiError, apiRequest } from "./api.js";
import { authRequest, getSession, requireAuthentication } from "./auth.js";

const $ = id => document.getElementById(id);
const state = {
    records: [], routes: new Map(), token: null,
    savedLoaded: false, routesLoaded: false, loading: false, action: null,
    loadGeneration: 0, loadController: null, editId: null, deleteId: null,
};
const number = value => new Intl.NumberFormat("en", { maximumFractionDigits: 2 }).format(value);

function message(id, text = "", type = "info") {
    const element = $(id);
    element.textContent = text;
    element.dataset.type = type;
    element.hidden = !text;
    element.setAttribute("role", type === "error" ? "alert" : "status");
    element.setAttribute("aria-live", type === "error" ? "assertive" : "polite");
}

function current(token = state.token) {
    return Boolean(token) && state.token === token && getSession()?.token === token;
}

function resetPrivateView() {
    state.loadGeneration += 1;
    state.loadController?.abort();
    state.records = [];
    state.routes.clear();
    state.token = null;
    state.savedLoaded = state.routesLoaded = state.loading = false;
    state.editId = state.deleteId = state.action = null;
    $("saved-list").replaceChildren();
    $("saved-count").textContent = "—";
    $("saved-empty").hidden = true;
    $("saved-workspace").hidden = true;
    $("session-check").hidden = true;
}

function sessionForAction() {
    const session = requireAuthentication();
    if (!session) return null;
    if (session.token !== state.token) {
        resetPrivateView();
        window.location.reload();
        return null;
    }
    return session;
}

// The backend enforces ownership. Unexpected response data is rejected before
// any record is displayed; the browser never chooses or sends an owner ID.
function savedRecord(value, ownerId) {
    if (!value || !Number.isSafeInteger(value.id) || value.id <= 0
        || value.user_id !== ownerId || !Number.isSafeInteger(value.route_id) || value.route_id <= 0
        || typeof value.label !== "string" || !value.label.trim()
        || !["fastest", "cleanest"].includes(value.preference)
        || typeof value.exposure_score !== "number" || !Number.isFinite(value.exposure_score)
        || value.exposure_score < 0) {
        throw new ApiError("The server did not confirm this change. Refresh your routes to check the result.", 502);
    }
    return value;
}

function routeCatalog(value) {
    if (!Array.isArray(value) || value.some(route => !route || !Number.isSafeInteger(route.id) || route.id <= 0
        || typeof route.start !== "string" || typeof route.end !== "string"
        || !Number.isInteger(route.duration_min) || route.duration_min <= 0
        || typeof route.distance_km !== "number" || !Number.isFinite(route.distance_km) || route.distance_km <= 0)) {
        throw new Error("Available routes could not be loaded.");
    }
    return new Map(value.map(route => [route.id, route]));
}

function errorMessage(error, action) {
    if (error.status === 403) return action === "load"
        ? "You don't have permission to view saved routes."
        : "You don't have permission to change this saved route.";
    if (error.status === 404) return action === "create"
        ? "This route is no longer available. Refresh the list and choose another route."
        : "This saved route is not available for this account. Refresh your list and try again.";
    if (error.status === 409 && error.message.toLowerCase().includes("already saved")) {
        return "That route is already saved. Edit its existing entry instead.";
    }
    if (error.status === 0) return "We couldn't confirm the change. Refresh your routes before trying again.";
    return error.message || "We couldn't complete this action. Please try again.";
}

function updateControls() {
    const authenticated = current();
    const locked = state.loading || Boolean(state.action) || !authenticated;
    for (const action of ["create", "edit", "delete"]) {
        const form = $(`${action}-saved-form`);
        form.querySelectorAll("input, select, button").forEach(element => { element.disabled = locked; });
        form.setAttribute("aria-busy", String(state.action === action));
    }
    $("create-route").disabled = locked || !state.routesLoaded || !state.routes.size;
    $("create-submit").disabled = locked || !state.savedLoaded || !state.routesLoaded || !state.routes.size;
    $("refresh-saved").disabled = locked;
    $("saved-list").querySelectorAll("button").forEach(button => { button.disabled = locked; });
    const labels = { create: ["Saving…", "Save route"], edit: ["Saving…", "Save changes"], delete: ["Removing…", "Remove route"] };
    for (const [action, text] of Object.entries(labels)) {
        $(`${action}-submit`).querySelector("[data-submit-label]").textContent = text[state.action === action ? 0 : 1];
    }
    $("saved-list").setAttribute("aria-busy", String(state.loading));
}

function element(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
}

function renderCard(record) {
    const route = state.routes.get(record.route_id);
    const card = element("article", "account-route");
    card.dataset.savedId = String(record.id);
    const header = element("div", "account-route-header");
    const badge = element("span", "account-badge", record.preference === "fastest" ? "Fastest" : "Cleanest");
    badge.dataset.preference = record.preference;
    header.append(element("h3", "", record.label), badge);
    card.append(header, element("p", "account-route-journey", route ? `${route.start} → ${route.end}` : `Route #${record.route_id}`));
    const meta = element("div", "account-route-meta");
    const values = route ? [["Duration", `${number(route.duration_min)} min`], ["Distance", `${number(route.distance_km)} km`]] : [];
    values.push(["Estimated exposure", number(record.exposure_score)]);
    for (const [label, value] of values) {
        const item = element("span", "", label);
        item.append(element("strong", "", value));
        meta.append(item);
    }
    const actions = element("div", "account-route-actions");
    for (const [action, label, className] of [["edit", "Edit", "account-secondary"], ["delete", "Remove", "account-danger"]]) {
        const button = element("button", className, label);
        button.type = "button";
        button.dataset.savedAction = action;
        button.dataset.id = String(record.id);
        button.setAttribute("aria-label", `${label} ${record.label}`);
        actions.append(button);
    }
    card.append(meta, actions);
    return card;
}

function renderRecords() {
    state.records.sort((a, b) => a.id - b.id);
    $("saved-list").replaceChildren(...state.records.map(renderCard));
    $("saved-count").textContent = state.savedLoaded ? String(state.records.length) : "—";
    $("saved-empty").hidden = !state.savedLoaded || state.loading || state.records.length > 0;
    updateControls();
}

function fillRouteOptions(select, selected = select.value, fallbackId = null) {
    select.replaceChildren(new Option(state.routesLoaded && !state.routes.size ? "No routes available" : "Choose a route", ""));
    for (const route of state.routes.values()) {
        const label = `#${route.id} · ${route.start} → ${route.end} · ${number(route.duration_min)} min`;
        select.add(new Option(label, String(route.id)));
    }
    if (fallbackId && !state.routes.has(fallbackId)) select.add(new Option(`Current route #${fallbackId}`, String(fallbackId)));
    select.value = String(selected || "");
    select.setCustomValidity("");
}

async function loadData() {
    const session = sessionForAction();
    if (!session || state.action) return;
    state.loadController?.abort();
    const controller = new AbortController();
    state.loadController = controller;
    const generation = ++state.loadGeneration;
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(20_000)]);
    state.loading = true;
    message("saved-feedback", "Refreshing your routes…");
    updateControls();
    try {
        const [saved, routes] = await Promise.allSettled([
            authRequest("/saved-routes", { signal }), apiRequest("/routes", { signal }),
        ]);
        if (generation !== state.loadGeneration || !current(session.token)) return;
        state.records = [];
        state.savedLoaded = state.routesLoaded = false;
        state.routes.clear();
        if (saved.status === "fulfilled") {
            try {
                if (!Array.isArray(saved.value)) throw new Error("Invalid saved-route list");
                state.records = saved.value.map(record => savedRecord(record, session.userId));
                state.savedLoaded = true;
                message("saved-feedback");
            } catch {
                message("saved-feedback", "We couldn't load your saved routes. Please refresh and try again.", "error");
            }
        } else if (saved.reason.name !== "AbortError" && saved.reason.status !== 401) {
            const text = saved.reason.status === 403 ? errorMessage(saved.reason, "load")
                : "We couldn't load your saved routes. Please refresh and try again.";
            message("saved-feedback", text, "error");
        }
        if (routes.status === "fulfilled") {
            try {
                state.routes = routeCatalog(routes.value);
                state.routesLoaded = true;
            } catch { /* Saved routes remain usable when public route details fail. */ }
        }
        message("catalog-feedback", state.routesLoaded
            ? state.routes.size ? "" : "There are no public routes yet. Check back after routes are added."
            : "Available routes could not be loaded. Use Refresh to try again.");
        fillRouteOptions($("create-route"));
        $("session-check").hidden = true;
        $("saved-workspace").hidden = false;
    } finally {
        if (generation === state.loadGeneration && current(session.token)) {
            state.loading = false;
            renderRecords();
        }
    }
}

function formValues(form, fallbackId = null) {
    const label = form.elements.label;
    label.value = label.value.trim();
    if (!label.value || [...label.value].length > 100) label.setCustomValidity("Enter a label between 1 and 100 characters.");
    const routeId = Number(form.elements.route_id.value);
    if (!Number.isSafeInteger(routeId) || routeId <= 0 || (!state.routes.has(routeId) && routeId !== fallbackId)) {
        form.elements.route_id.setCustomValidity("Choose an available route.");
    }
    if (!["fastest", "cleanest"].includes(form.elements.preference.value)) {
        form.elements.preference.setCustomValidity("Choose a preference.");
    }
    if (!form.reportValidity()) return null;
    return { route_id: routeId, label: label.value, preference: form.elements.preference.value };
}

function upsert(record) {
    state.records = state.records.filter(item => item.id !== record.id).concat(record);
    renderRecords();
}

function unavailableRecord(id, dialogId, error, action) {
    if (error.status !== 404) return false;
    state.records = state.records.filter(record => record.id !== id);
    $(dialogId).close();
    renderRecords();
    message("saved-feedback", errorMessage(error, action), "error");
    $("saved-feedback").focus();
    return true;
}

async function createSavedRoute(event) {
    event.preventDefault();
    const session = sessionForAction();
    if (!session || state.loading || state.action || !state.savedLoaded || !state.routesLoaded) return;
    const form = $("create-saved-form");
    const payload = formValues(form);
    if (!payload) return;
    state.action = "create";
    message("create-feedback");
    updateControls();
    try {
        const result = savedRecord(await authRequest("/saved-routes", { method: "POST", body: payload }), session.userId);
        if (!current(session.token)) return;
        upsert(result);
        form.reset();
        message("create-feedback", "Route saved to your collection.", "success");
    } catch (error) {
        if (current(session.token) && error.name !== "AbortError" && error.status !== 401) {
            message("create-feedback", errorMessage(error, "create"), "error");
        }
    } finally {
        state.action = null;
        updateControls();
    }
}

function openDialog(action, id) {
    if (!sessionForAction() || state.loading || state.action) return;
    const record = state.records.find(item => item.id === id);
    if (!record) {
        message("saved-feedback", "This saved route is no longer available. Refresh your list.", "error");
        return;
    }
    message(`${action}-feedback`);
    if (action === "edit") {
        state.editId = id;
        fillRouteOptions($("edit-route"), record.route_id, record.route_id);
        $("edit-label").value = record.label;
        $("edit-label").setCustomValidity("");
        $("edit-preference").value = record.preference;
        $("edit-saved-dialog").showModal();
    } else {
        state.deleteId = id;
        $("delete-saved-label").textContent = record.label;
        $("delete-saved-dialog").showModal();
    }
}

async function editSavedRoute(event) {
    event.preventDefault();
    const session = sessionForAction();
    const record = state.records.find(item => item.id === state.editId);
    if (!session || !record || state.loading || state.action) return;
    const values = formValues($("edit-saved-form"), record.route_id);
    if (!values) return;
    const changes = Object.fromEntries(Object.entries(values).filter(([key, value]) => value !== record[key]));
    if (!Object.keys(changes).length) {
        message("edit-feedback", "Make a change before saving.");
        return;
    }
    state.action = "edit";
    message("edit-feedback");
    updateControls();
    try {
        const result = savedRecord(await authRequest(`/saved-routes/${record.id}`, { method: "PATCH", body: changes }), session.userId);
        if (!current(session.token)) return;
        upsert(result);
        $("edit-saved-dialog").close();
        message("saved-feedback", "Your saved route has been updated.", "success");
        $("saved-list-title").focus();
    } catch (error) {
        if (current(session.token) && error.name !== "AbortError" && error.status !== 401
            && !unavailableRecord(record.id, "edit-saved-dialog", error, "edit")) {
            message("edit-feedback", errorMessage(error, "edit"), "error");
        }
    } finally {
        state.action = null;
        updateControls();
    }
}

async function deleteSavedRoute(event) {
    event.preventDefault();
    const session = sessionForAction();
    const record = state.records.find(item => item.id === state.deleteId);
    if (!session || !record || state.loading || state.action) return;
    state.action = "delete";
    message("delete-feedback");
    updateControls();
    try {
        await authRequest(`/saved-routes/${record.id}`, { method: "DELETE" });
        if (!current(session.token)) return;
        state.records = state.records.filter(item => item.id !== record.id);
        $("delete-saved-dialog").close();
        renderRecords();
        message("saved-feedback", "Route removed from your collection.", "success");
        $("saved-list-title").focus();
    } catch (error) {
        if (current(session.token) && error.name !== "AbortError" && error.status !== 401
            && !unavailableRecord(record.id, "delete-saved-dialog", error, "delete")) {
            message("delete-feedback", errorMessage(error, "delete"), "error");
        }
    } finally {
        state.action = null;
        updateControls();
    }
}

function initializeSavedRoutes() {
    if (document.body?.dataset.page !== "saved-routes") return;
    const session = requireAuthentication();
    if (!session) { $("session-check").hidden = true; return; }
    state.token = session.token;
    window.addEventListener("demai:session-cleared", resetPrivateView);
    $("refresh-saved").addEventListener("click", loadData);
    $("create-saved-form").addEventListener("submit", createSavedRoute);
    $("edit-saved-form").addEventListener("submit", editSavedRoute);
    $("delete-saved-form").addEventListener("submit", deleteSavedRoute);
    for (const id of ["create-saved-form", "edit-saved-form"]) {
        const clearValidity = event => event.target.setCustomValidity?.("");
        $(id).addEventListener("input", clearValidity);
        $(id).addEventListener("change", clearValidity);
    }
    $("create-route").addEventListener("change", () => {
        const route = state.routes.get(Number($("create-route").value));
        if (route && !$("create-label").value.trim()) {
            $("create-label").value = [...`${route.start} to ${route.end}`].slice(0, 100).join("");
        }
    });
    $("saved-list").addEventListener("click", event => {
        const button = event.target.closest("button[data-saved-action]");
        if (button && ["edit", "delete"].includes(button.dataset.savedAction)) {
            openDialog(button.dataset.savedAction, Number(button.dataset.id));
        }
    });
    document.querySelectorAll("[data-close-dialog]").forEach(button => {
        button.addEventListener("click", () => { if (!state.action) $(button.dataset.closeDialog).close(); });
    });
    for (const action of ["edit", "delete"]) {
        const dialog = $(`${action}-saved-dialog`);
        dialog.addEventListener("cancel", event => { if (state.action) event.preventDefault(); });
        dialog.addEventListener("close", () => {
            state[action === "edit" ? "editId" : "deleteId"] = null;
        });
    }
    loadData();
}

if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", initializeSavedRoutes, { once: true });
else initializeSavedRoutes();
