/* Shared navigation enhancement. Access control stays on the FastAPI backend. */
(() => {
    function validSession() {
        try {
            const token = sessionStorage.getItem("demai_access_token");
            if (!token) return false;
            const part = token.split(".")[1];
            if (!part) return false;
            const encoded = part.replace(/-/g, "+").replace(/_/g, "/");
            const decoded = JSON.parse(atob(encoded.padEnd(Math.ceil(encoded.length / 4) * 4, "=")));
            return typeof decoded.exp === "number" && decoded.exp * 1000 > Date.now();
        } catch {
            return false;
        }
    }

    function updateNavigation() {
        // Auth pages and Saved Routes have their own authentication UI.
        if (document.body?.classList.contains("account-app")) return;
        const signedIn = validSession();
        document.querySelectorAll(".topbar .login, .routes-topbar .routes-login-link").forEach(link => {
            if (signedIn) {
                link.textContent = "MY ROUTES ↗";
                link.setAttribute("href", "/app/saved-routes.html");
            } else {
                link.textContent = "SIGN IN ↗";
                link.setAttribute("href", "/app/login.html");
            }
        });
    }

    if (document.readyState === "loading") {
        document.addEventListener("DOMContentLoaded", updateNavigation, { once: true });
    } else {
        updateNavigation();
    }
    window.addEventListener("pageshow", updateNavigation);
    window.addEventListener("storage", updateNavigation);
    window.addEventListener("demai:auth-changed", updateNavigation);
    window.addEventListener("demai:session-cleared", updateNavigation);
})();
