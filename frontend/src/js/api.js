
const TOKEN_KEY = "demai_access_token";

export function saveToken(token) {
    sessionStorage.setItem(TOKEN_KEY, token);
}
export function getToken() {
    return sessionStorage.getItem(TOKEN_KEY);
}
export function removeToken() {
    sessionStorage.removeItem(TOKEN_KEY);
}
export function isLoggedIn() {
    return getToken() !== null;
}
export async function apiRequest(path, options = {}) {
    const method = options.method || "GET";
    const body = options.body;
    const token = getToken();
    const headers = {};

    if (body !== undefined && body !== null) {
        headers["Content-Type"] = "application/json";
    }

    if (token) {
        headers["Authorization"] = `Bearer ${token}`;
    }

    if (options.authRequired && !token) {
        throw new Error("Please log in to continue.");
    }

    let response;

    try {
        response = await fetch(path, {
            method: method,
            headers: headers,
            ...(body !== undefined && body !== null
                ? { body: JSON.stringify(body) }
                : {})
        });
    } catch (error) {
        throw new Error("Cannot connect to the server. Please try again.");
    }

    if (response.status === 204) {
        return null;
    }

    const text = await response.text();
    let data = null;

    if (text) {
        try {
            data = JSON.parse(text);
        } catch {
            data = text;
        }
    }

    if (!response.ok) {
        let message = data?.detail || `Request failed: ${response.status}`;

        if (Array.isArray(message)) {
            message = message.map(error => error.msg).join(", ");
        }

        if (typeof message !== "string") {
            message = `Request failed: ${response.status}`;
        }

        throw new Error(message);
    }

    return data;
}
