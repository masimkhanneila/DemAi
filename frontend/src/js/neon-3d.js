
const CENTER = [76.924, 43.247];

const CAMERA = {
    center: CENTER,
    zoom: 13.8,
    pitch: 65,
    bearing: -28
};

const FAST_ROUTE = [
    [76.898, 43.239],
    [76.904, 43.240],
    [76.910, 43.243],
    [76.921, 43.246],
    [76.932, 43.249],
    [76.943, 43.251],
    [76.952, 43.254]
];

const CLEAN_ROUTE = [
    [76.898, 43.239],
    [76.902, 43.245],
    [76.911, 43.250],
    [76.923, 43.253],
    [76.936, 43.256],
    [76.944, 43.257],
    [76.952, 43.254]
];

let map;
let mode3D = true;
let lights = true;
let selectedRoute = "both";

const element = id => document.getElementById(id);

function updateClock() {
    const time = new Intl.DateTimeFormat("en-GB", {
        timeZone: "Asia/Almaty",
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
        hour12: false
    }).format(new Date());

    element("clock").textContent = time + " ALMT";
}

updateClock();
setInterval(updateClock, 1000);

async function fetchCount(url, target) {
    try {
        const response = await fetch(url);

        if (!response.ok) {
            throw new Error("API unavailable");
        }

        const data = await response.json();

        if (!Array.isArray(data)) {
            throw new Error("Unexpected response");
        }

        element(target).textContent = data.length;
        return true;
    } catch {
        element(target).textContent = "—";
        return false;
    }
}

async function loadStatistics() {
    const results = await Promise.all([
        fetchCount("/routes", "route-count"),
        fetchCount("/stations", "station-count")
    ]);

    const connected = results.every(Boolean);

    element("backend-status").textContent = connected ? "ONLINE" : "OFFLINE";
    element("connection-text").textContent = connected ? "API CONNECTED" : "API OFFLINE";
    element("backend-status").style.color = connected ? "#75ffac" : "#ff6070";
}

loadStatistics();

function roadFilter(types) {
    return [
        "in",
        ["get", "class"],
        ["literal", types]
    ];
}

function lineStyle(color, width, opacity, blur = 0) {
    return {
        "line-color": color,
        "line-width": [
            "interpolate",
            ["linear"],
            ["zoom"],
            9, width * 0.4,
            14, width,
            17, width * 1.6
        ],
        "line-opacity": opacity,
        "line-blur": blur
    };
}

function cityStyle() {
    const major = [
        "motorway",
        "trunk",
        "primary",
        "secondary",
        "tertiary"
    ];

    const minor = [
        "minor",
        "residential",
        "street",
        "service",
        "path",
        "pedestrian",
        "living_street"
    ];

    function layer(id, type, sourceLayer, paint, filter) {
        return {
            id,
            type,
            source: "city",
            "source-layer": sourceLayer,
            ...(filter ? { filter } : {}),
            paint
        };
    }

    return {
        version: 8,
        sources: {
            city: {
                type: "vector",
                url: "https://tiles.openfreemap.org/planet",
                attribution: "© OpenFreeMap © OpenStreetMap contributors"
            }
        },
        layers: [
            {
                id: "background",
                type: "background",
                paint: {
                    "background-color": "#07151b"
                }
            },
            layer(
                "land",
                "fill",
                "landcover",
                {
                    "fill-color": "#10221e",
                    "fill-opacity": 0.65
                }
            ),
            layer(
                "parks",
                "fill",
                "landuse",
                {
                    "fill-color": "#103b2e",
                    "fill-opacity": 0.7
                },
                roadFilter(["park", "grass", "forest", "wood"])
            ),
            layer(
                "water",
                "fill",
                "water",
                {
                    "fill-color": "#174a60",
                    "fill-opacity": 0.95
                }
            ),
            layer(
                "water-glow",
                "line",
                "waterway",
                lineStyle("#35d6ff", 6, 0.35, 5)
            ),
            layer(
                "small-roads",
                "line",
                "transportation",
                lineStyle("#426962", 1.2, 0.8),
                roadFilter(minor)
            ),
            layer(
                "roads-glow",
                "line",
                "transportation",
                lineStyle("#47ff9e", 12, 0.38, 7),
                roadFilter(major)
            ),
            layer(
                "roads-base",
                "line",
                "transportation",
                lineStyle("#1d7957", 5, 0.9),
                roadFilter(major)
            ),
            layer(
                "roads-neon",
                "line",
                "transportation",
                lineStyle("#8affbd", 1.8, 1),
                roadFilter(major)
            ),
            layer(
                "buildings",
                "fill-extrusion",
                "building",
                {
                    "fill-extrusion-color": "#376d71",
                    "fill-extrusion-height": [
                        "interpolate",
                        ["linear"],
                        ["zoom"],
                        12, 0,
                        13, ["coalesce", ["get", "render_height"], 12]
                    ],
                    "fill-extrusion-base": [
                        "coalesce",
                        ["get", "render_min_height"],
                        0
                    ],
                    "fill-extrusion-opacity": 0.9,
                    "fill-extrusion-vertical-gradient": true
                }
            )
        ]
    };
}

function addRoute(id, coordinates, color) {
    map.addSource(id, {
        type: "geojson",
        data: {
            type: "Feature",
            properties: {
                demo: true
            },
            geometry: {
                type: "LineString",
                coordinates
            }
        }
    });

    map.addLayer({
        id: id + "-glow",
        type: "line",
        source: id,
        layout: {
            "line-cap": "round",
            "line-join": "round"
        },
        paint: {
            "line-color": color,
            "line-width": 18,
            "line-blur": 9,
            "line-opacity": 0.65
        }
    });

    map.addLayer({
        id: id + "-line",
        type: "line",
        source: id,
        layout: {
            "line-cap": "round",
            "line-join": "round"
        },
        paint: {
            "line-color": color,
            "line-width": 5,
            "line-opacity": 0.95
        }
    });

    map.addLayer({
        id: id + "-center",
        type: "line",
        source: id,
        layout: {
            "line-cap": "round",
            "line-join": "round"
        },
        paint: {
            "line-color": "#ffffff",
            "line-width": 1
        }
    });
}

function addPoint(coordinates, end = false) {
    const marker = document.createElement("div");
    marker.className = end ? "map-pin end" : "map-pin";

    new maplibregl.Marker({
        element: marker
    }).setLngLat(coordinates).addTo(map);
}

function updateRoutes() {
    if (!map || !map.getLayer("fast-line")) {
        return;
    }

    ["fast", "clean"].forEach(route => {
        const visible =
            selectedRoute === "both" ||
            selectedRoute === "fastest" && route === "fast" ||
            selectedRoute === "cleanest" && route === "clean";

        ["glow", "line", "center"].forEach(part => {
            map.setLayoutProperty(
                route + "-" + part,
                "visibility",
                visible ? "visible" : "none"
            );
        });
    });
}

function updateLighting() {
    if (!map || !map.getLayer("buildings")) {
        return;
    }

    map.setPaintProperty(
        "buildings",
        "fill-extrusion-color",
        lights ? "#376d71" : "#182d37"
    );

    try {
        map.setLight({
            anchor: "viewport",
            color: lights ? "#8cffdb" : "#b0b9c7",
            intensity: lights ? 0.85 : 0.3,
            position: [1.4, 205, 65]
        });
    } catch (error) {
        console.warn("Lighting adjustment unavailable:", error);
    }

    element("toggle-light").querySelector("span").textContent =
        lights ? "ON" : "OFF";
}

function bindButtons() {
    document.querySelectorAll("[data-route]").forEach(button => {
        button.addEventListener("click", () => {
            selectedRoute = button.dataset.route;

            document.querySelectorAll("[data-route]").forEach(item => {
                item.classList.toggle("active", item === button);
            });

            updateRoutes();
        });
    });

    element("toggle-3d").addEventListener("click", () => {
        if (!map) {
            return;
        }

        mode3D = !mode3D;

        map.easeTo({
            pitch: mode3D ? 65 : 0,
            bearing: mode3D ? -28 : 0,
            duration: 1100
        });

        map.setLayoutProperty(
            "buildings",
            "visibility",
            mode3D ? "visible" : "none"
        );

        element("toggle-3d").querySelector("span").textContent =
            mode3D ? "ON" : "OFF";
    });

    element("toggle-light").addEventListener("click", () => {
        lights = !lights;
        updateLighting();
    });

    element("map-reset").addEventListener("click", () => {
        if (map) {
            map.flyTo({
                ...CAMERA,
                duration: 1300
            });
        }
    });

    element("zoom-in").addEventListener("click", () => {
        if (map) {
            map.zoomIn();
        }
    });

    element("zoom-out").addEventListener("click", () => {
        if (map) {
            map.zoomOut();
        }
    });
}

function startMap() {
    bindButtons();

    if (!window.maplibregl) {
        element("map-status").textContent = "LIBRARY UNAVAILABLE";
        element("map-message").textContent = "CHECK INTERNET CONNECTION";
        return;
    }

    try {
        map = new maplibregl.Map({
            container: "map",
            style: cityStyle(),
            ...CAMERA,
            antialias: true,
            maxPitch: 80,
            attributionControl: true
        });

        map.on("load", () => {
            addRoute("fast", FAST_ROUTE, "#49e5f4");
            addRoute("clean", CLEAN_ROUTE, "#75ffac");

            addPoint(FAST_ROUTE[0]);
            addPoint(FAST_ROUTE[FAST_ROUTE.length - 1], true);

            updateRoutes();
            updateLighting();

            element("map-status").textContent = "3D MAP READY";
            element("map-message").style.display = "none";
        });

        map.on("error", event => {
            console.warn("Map error:", event.error);

            if (!map.loaded()) {
                element("map-status").textContent = "MAP ERROR";
                element("map-message").textContent =
                    "UNABLE TO LOAD MAP TILES";
            }
        });
    } catch (error) {
        console.error(error);
        element("map-status").textContent = "MAP UNAVAILABLE";
        element("map-message").textContent =
            "WEBGL OR MAP INITIALIZATION FAILED";
    }
}

startMap();

