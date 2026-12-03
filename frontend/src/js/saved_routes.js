const destination = new URL("saved-routes.html", window.location.href);
destination.search = window.location.search;
destination.hash = window.location.hash;
window.location.replace(destination.pathname + destination.search + destination.hash);
