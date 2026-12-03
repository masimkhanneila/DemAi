"""Assignment 8 — Stations & Admin frontend (Adilet).

Checks that the pages are served by FastAPI and that every request made by
stations.js / admin.js behaves as the UI expects. Open-Meteo is never called:
fetch_current_pm25 is replaced with monkeypatch.
"""

from models.station import Station
from services import air_quality_service
from services.air_quality_service import AirQualityReading, AirQualityTimeoutError


def test_station_pages_and_scripts_are_served(api_client):
    for path in ("/app/stations.html", "/app/admin.html", "/js/stations.js",
                 "/js/admin.js", "/css/stations.css"):
        response = api_client.get(path)
        assert response.status_code == 200, path

    assert 'src="/js/stations.js"' in api_client.get("/app/stations.html").text
    assert 'src="/js/admin.js"' in api_client.get("/app/admin.html").text


def test_station_list_has_category_for_ui(api_client, station_ids):
    stations = {s["id"]: s for s in api_client.get("/stations").json()}
    assert stations[station_ids[0]]["air_quality"] == "high"      # pm25 = 80
    assert stations[station_ids[1]]["air_quality"] == "moderate"  # pm25 = 20


def test_admin_form_crud_flow(api_client, auth_headers):
    admin = auth_headers["admin"]

    created = api_client.post("/stations", headers=admin, json={
        "name": "Koktobe", "location": "Almaty", "pm25": 9,
        "latitude": 43.2276, "longitude": 76.9762,
    })
    assert created.status_code == 201
    station = created.json()
    assert station["air_quality"] == "low"

    updated = api_client.patch(f"/stations/{station['id']}", headers=admin, json={
        "name": "Koktobe hill", "location": "Almaty", "pm25": 40,
        "latitude": 43.2276, "longitude": 76.9762,
    })
    assert updated.status_code == 200
    assert updated.json()["air_quality"] == "high"

    assert api_client.delete(f"/stations/{station['id']}", headers=admin).status_code == 204
    assert api_client.get(f"/stations/{station['id']}").status_code == 404


def test_station_writes_require_admin(api_client, auth_headers, station_ids):
    user = auth_headers["user"]
    body = {"name": "X", "location": "Y", "pm25": 1}
    assert api_client.post("/stations", json=body).status_code == 401
    assert api_client.post("/stations", headers=user, json=body).status_code == 403
    assert api_client.patch(f"/stations/{station_ids[0]}", headers=user, json={"pm25": 1}).status_code == 403
    assert api_client.delete(f"/stations/{station_ids[0]}", headers=user).status_code == 403
    assert api_client.post(f"/stations/{station_ids[0]}/refresh-air-quality", headers=user).status_code == 403


def test_delete_station_used_by_route_shows_conflict(api_client, auth_headers, station_ids):
    admin = auth_headers["admin"]
    api_client.post("/routes", headers=admin, json={
        "start": "A", "end": "B", "distance_km": 2, "duration_min": 5, "station_id": station_ids[0],
    })
    response = api_client.delete(f"/stations/{station_ids[0]}", headers=admin)
    assert response.status_code == 409
    assert response.json()["detail"]  # admin.js shows this text in the row


def test_refresh_then_get_returns_stored_value(api_client, auth_headers, db_session, monkeypatch):
    station = Station(name="Center", location="Almaty", pm25=80, latitude=43.2389, longitude=76.8897)
    db_session.add(station)
    db_session.flush()
    monkeypatch.setattr(
        air_quality_service, "fetch_current_pm25",
        lambda lat, lon: AirQualityReading(pm25=11.0, measured_at="2026-12-03T15:00"),
    )

    refreshed = api_client.post(f"/stations/{station.id}/refresh-air-quality", headers=auth_headers["admin"])
    assert refreshed.status_code == 200

    # The UI reads the station again to confirm the value is in PostgreSQL.
    stored = api_client.get(f"/stations/{station.id}").json()
    assert stored["pm25"] == 11.0
    assert stored["air_quality"] == "low"


def test_refresh_error_has_message_and_keeps_value(api_client, auth_headers, db_session, monkeypatch):
    station = Station(name="Center", location="Almaty", pm25=80, latitude=43.2389, longitude=76.8897)
    db_session.add(station)
    db_session.flush()

    def timeout(lat, lon):
        raise AirQualityTimeoutError("Open-Meteo did not respond in time")

    monkeypatch.setattr(air_quality_service, "fetch_current_pm25", timeout)

    response = api_client.post(f"/stations/{station.id}/refresh-air-quality", headers=auth_headers["admin"])
    assert response.status_code == 504
    assert "Open-Meteo" in response.json()["detail"]
    assert api_client.get(f"/stations/{station.id}").json()["pm25"] == 80
