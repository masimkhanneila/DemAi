import { ApiError, apiRequest, getToken, saveToken, removeToken } from "./api.js";

const EMAIL_KEY = "demai_account_email";
const REGISTRATION_EMAIL_KEY = "demai_registration_email";
const DEFAULT_RETURN = "/app/saved-routes.html";
const RETURN_PATHS = new Set([
    "/app/", "/app/index.html", "/app/routes.html", "/app/stations.html",
    "/app/saved-routes.html", "/app/admin.html",
]);
const pendingRequests = new Set();
let expiryTimer = null;
let activeToken = null;
let redirecting = false;

export function decodeSessionToken(token) {
    try {
        if (typeof token !== "string") return null;
        const parts = token.split(".");
        if (parts.length !== 3 || parts.some(part => !part)) return null;
        const encoded = parts[1].replace(/-/g, "+").replace(/_/g, "/");
        const padded = encoded.padEnd(Math.ceil(encoded.length / 4) * 4, "=");
        const bytes = Uint8Array.from(atob(padded), char => char.charCodeAt(0));
        const payload = JSON.parse(new TextDecoder().decode(bytes));
        const userId = Number(payload.sub);
        const expiresAt = payload.exp * 1000;
        if (typeof payload.sub !== "string" || !/^\d+$/.test(payload.sub)
            || !Number.isSafeInteger(userId) || userId <= 0
            || typeof payload.exp !== "number" || !Number.isFinite(expiresAt)
            || expiresAt <= 0) return null;
        return { userId, expiresAt };
    } catch {
        return null;
    }
}

export function getSession() {
    const token = getToken();
    const claims = decodeSessionToken(token);
    if (!claims || claims.expiresAt <= Date.now()) return null;
    return { token, ...claims, email: sessionStorage.getItem(EMAIL_KEY) || "" };
}

export function safeReturnPath(value) {
    if (typeof value !== "string" || !value.trim()) return DEFAULT_RETURN;
    try {
        const url = new URL(value, `${window.location.origin}/app/`);
        if (url.origin !== window.location.origin) return DEFAULT_RETURN;
        // Existing overview/routes links use the foundation's underscore name.
        if (url.pathname === "/app/saved_routes.html") url.pathname = DEFAULT_RETURN;
        if (!RETURN_PATHS.has(url.pathname)) return DEFAULT_RETURN;
        return url.pathname + url.search + url.hash;
    } catch {
        return DEFAULT_RETURN;
    }
}

function isProtectedPage() {
    return typeof document !== "undefined" && document.body?.dataset.authRequired === "true";
}

function currentReturnPath() {
    return safeReturnPath(window.location.pathname + window.location.search + window.location.hash);
}

function concealPrivateContent() {
    if (typeof document === "undefined") return;
    document.querySelectorAll("[data-protected-content]").forEach(element => { element.hidden = true; });
    document.querySelectorAll("[data-private-content]").forEach(element => element.replaceChildren());
    document.querySelectorAll("[data-protected-content] form").forEach(form => form.reset());
    document.querySelectorAll("dialog[open]").forEach(dialog => dialog.close());
}

function clearSession() {
    removeToken();
    sessionStorage.removeItem(EMAIL_KEY);
    sessionStorage.removeItem(REGISTRATION_EMAIL_KEY);
    window.clearTimeout(expiryTimer);
    expiryTimer = null;
    activeToken = null;
    pendingRequests.forEach(controller => controller.abort());
    pendingRequests.clear();
    concealPrivateContent();
    updateAccountDisplay(null);
    window.dispatchEvent(new CustomEvent("demai:session-cleared"));
}

function failureReason(token) {
    const claims = decodeSessionToken(token);
    return !token ? "required" : claims && claims.expiresAt <= Date.now() ? "expired" : "invalid";
}

function redirectToLogin(reason) {
    if (redirecting) return;
    const next = currentReturnPath();
    redirecting = true;
    clearSession();
    const query = new URLSearchParams({ reason, next });
    window.location.replace(`/app/login.html?${query}`);
}

function watchExpiry(session) {
    window.clearTimeout(expiryTimer);
    const delay = Math.min(Math.max(0, session.expiresAt - Date.now()), 2_147_483_647);
    expiryTimer = window.setTimeout(synchronizeSession, delay);
}

function updateAccountDisplay(session) {
    if (typeof document === "undefined") return;
    document.querySelectorAll("[data-session-email]").forEach(element => {
        element.textContent = session?.email || (session ? "Your account" : "");
    });
    document.querySelectorAll("[data-logout]").forEach(element => { element.hidden = !session; });
    document.querySelectorAll("[data-login-link]").forEach(element => { element.hidden = Boolean(session); });
}

function synchronizeSession() {
    const session = getSession();
    if (!session) {
        const reason = failureReason(getToken());
        if (isProtectedPage()) redirectToLogin(reason);
        else {
            clearSession();
            updateAccountDisplay(null);
        }
        return;
    }
    if (isProtectedPage() && activeToken && activeToken !== session.token) {
        concealPrivateContent();
        pendingRequests.forEach(controller => controller.abort());
        window.location.reload();
        return;
    }
    activeToken = session.token;
    watchExpiry(session);
    updateAccountDisplay(session);
}

export function requireAuthentication() {
    const session = getSession();
    if (!session) {
        redirectToLogin(failureReason(getToken()));
        return null;
    }
    activeToken = session.token;
    watchExpiry(session);
    return session;
}

export async function authRequest(path, options = {}) {
    const session = requireAuthentication();
    if (!session) throw new ApiError("Please sign in to continue.", 401);
    const controller = new AbortController();
    const signal = options.signal
        ? AbortSignal.any([controller.signal, options.signal]) : controller.signal;
    pendingRequests.add(controller);
    try {
        const data = await apiRequest(path, { ...options, authRequired: true, signal });
        if (getToken() !== session.token) {
            synchronizeSession();
            throw new DOMException("The session changed.", "AbortError");
        }
        return data;
    } catch (error) {
        if (error.status === 401 && (!getToken() || getToken() === session.token)) {
            redirectToLogin("invalid");
        }
        throw error;
    } finally {
        pendingRequests.delete(controller);
    }
}

export async function login(email, password) {
    const normalizedEmail = email.trim().toLowerCase();
    const result = await apiRequest("/auth/login", {
        method: "POST", body: { email: normalizedEmail, password },
    });
    const claims = decodeSessionToken(result?.access_token);
    if (!claims || claims.expiresAt <= Date.now()
        || typeof result.token_type !== "string" || result.token_type.toLowerCase() !== "bearer") {
        throw new ApiError("We could not sign you in. Please try again.", 502);
    }
    saveToken(result.access_token);
    sessionStorage.setItem(EMAIL_KEY, normalizedEmail);
    window.dispatchEvent(new CustomEvent("demai:auth-changed"));
    return getSession();
}

export function registerAccount(email, password) {
    return apiRequest("/auth/register", {
        method: "POST", body: { email: email.trim().toLowerCase(), password },
    });
}

export function logout() {
    if (redirecting) return;
    redirecting = true;
    clearSession();
    window.location.replace("/app/login.html?reason=logout");
}

function showFeedback(text, type = "info") {
    const element = document.getElementById("auth-feedback");
    if (!element) return;
    element.textContent = text;
    element.dataset.type = type;
    element.hidden = !text;
    element.setAttribute("role", type === "error" ? "alert" : "status");
    element.setAttribute("aria-live", type === "error" ? "assertive" : "polite");
}

function setBusy(form, busy, busyText) {
    const button = form.querySelector('button[type="submit"]');
    const label = button.querySelector("[data-submit-label]") || button;
    if (!label.dataset.idleLabel) label.dataset.idleLabel = label.textContent;
    label.textContent = busy ? busyText : label.dataset.idleLabel;
    button.disabled = busy;
    form.setAttribute("aria-busy", String(busy));
}

function wirePasswordToggles() {
    document.querySelectorAll("[data-toggle-password]").forEach(button => {
        button.addEventListener("click", () => {
            const input = document.getElementById(button.dataset.togglePassword);
            const show = input.type === "password";
            input.type = show ? "text" : "password";
            button.setAttribute("aria-pressed", String(show));
            button.setAttribute("aria-label", show ? "Hide password" : "Show password");
            button.textContent = show ? "HIDE" : "SHOW";
        });
    });
}

function wireAuthForm(form, page, next) {
    const confirmation = document.getElementById("password-confirm");
    if (confirmation) {
        form.elements.password.addEventListener("input", () => confirmation.setCustomValidity(""));
        confirmation.addEventListener("input", () => confirmation.setCustomValidity(""));
    }
    form.addEventListener("submit", async event => {
        event.preventDefault();
        if (form.getAttribute("aria-busy") === "true") return;
        showFeedback("");
        const email = form.elements.email.value.trim();
        const password = form.elements.password.value;
        form.elements.email.value = email;
        if (confirmation && confirmation.value !== password) {
            confirmation.setCustomValidity("Passwords do not match.");
        }
        if (!form.reportValidity()) return;
        setBusy(form, true, page === "login" ? "Signing in…" : "Creating account…");
        try {
            if (page === "login") {
                await login(email, password);
                form.elements.password.value = "";
                window.location.replace(next);
            } else {
                await registerAccount(email, password);
                sessionStorage.setItem(REGISTRATION_EMAIL_KEY, email.toLowerCase());
                form.reset();
                const query = new URLSearchParams({ registered: "1", next });
                window.location.replace(`/app/login.html?${query}`);
            }
        } catch (error) {
            const message = page === "login" && error.status === 401
                ? "Email or password is incorrect."
                : page === "register" && error.status === 409
                    ? "An account with this email already exists. Sign in instead."
                    : error.message || "Something went wrong. Please try again.";
            showFeedback(message, "error");
        } finally {
            setBusy(form, false);
        }
    });
}

function initializeAuth() {
    const page = document.body?.dataset.page;
    const params = new URLSearchParams(window.location.search);
    const next = safeReturnPath(params.get("next"));
    const token = getToken();
    const session = getSession();

    document.querySelectorAll("[data-logout]").forEach(button => button.addEventListener("click", logout));
    window.addEventListener("demai:unauthorized", () => {
        if (isProtectedPage() && !getSession()) redirectToLogin("invalid");
        else synchronizeSession();
    });
    window.addEventListener("demai:auth-changed", synchronizeSession);
    window.addEventListener("storage", synchronizeSession);
    document.addEventListener("visibilitychange", () => {
        if (document.visibilityState === "visible") synchronizeSession();
    });
    window.addEventListener("pageshow", event => {
        if (event.persisted && isProtectedPage()) {
            concealPrivateContent();
            if (requireAuthentication()) window.location.reload();
        } else synchronizeSession();
    });

    if (page === "login" || page === "register") {
        if (session) {
            window.location.replace(next);
            return;
        }
        const reason = params.get("reason") || (token ? failureReason(token) : "");
        const registrationEmail = page === "login" && params.get("registered") === "1"
            ? sessionStorage.getItem(REGISTRATION_EMAIL_KEY) : null;
        clearSession();
        document.querySelectorAll("[data-auth-switch]").forEach(link => {
            const url = new URL(link.getAttribute("href"), window.location.href);
            url.searchParams.set("next", next);
            link.href = url.pathname + url.search;
        });
        const notices = {
            required: ["Sign in to see your saved routes.", "info"],
            expired: ["Your session expired. Sign in again to continue.", "info"],
            invalid: ["Your session is no longer valid. Please sign in again.", "error"],
            logout: ["You have been signed out.", "success"],
        };
        if (page === "login" && params.get("registered") === "1") {
            showFeedback("Your account is ready. Sign in to continue.", "success");
            if (registrationEmail) document.getElementById("email").value = registrationEmail;
        } else if (notices[reason]) showFeedback(...notices[reason]);
        const form = document.getElementById(`${page}-form`);
        if (form) wireAuthForm(form, page, next);
        wirePasswordToggles();
    } else {
        synchronizeSession();
    }
    updateAccountDisplay(getSession());
}

if (typeof document !== "undefined") {
    if (document.readyState === "loading") {
        document.addEventListener("DOMContentLoaded", initializeAuth, { once: true });
    } else initializeAuth();
}
