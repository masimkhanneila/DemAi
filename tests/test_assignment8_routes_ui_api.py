def test_routes_admin_status_requires_admin(api_client, auth_headers):
    assert api_client.get("/routes/admin/status").status_code == 401
    assert api_client.get("/routes/admin/status", headers=auth_headers["user"]).status_code == 403
    response = api_client.get("/routes/admin/status", headers=auth_headers["admin"])
    assert response.status_code == 200
    assert response.json() == {"admin": True}


def test_route_comparison_and_saving_flow(api_client, auth_headers, station_ids):
    admin = auth_headers["admin"]
    user = auth_headers["user"]
    route_a = api_client.post("/routes", headers=admin, json={
        "start": "Central Almaty", "end": "Campus", "distance_km": 5,
        "duration_min": 12, "station_id": station_ids[0],
    })
    route_b = api_client.post("/routes", headers=admin, json={
        "start": "Central Almaty", "end": "Campus", "distance_km": 6,
        "duration_min": 18, "station_id": station_ids[1],
    })
    assert route_a.status_code == 201
    assert route_b.status_code == 201
    first_id = route_a.json()["id"]
    second_id = route_b.json()["id"]
    comparison = api_client.get("/routes/compare", params={"start": "Central Almaty", "end": "Campus"})
    assert comparison.status_code == 200
    result = comparison.json()
    assert result["fastest"]["id"] == first_id
    assert result["cleanest"]["id"] == second_id
    saved = api_client.post("/saved-routes", headers=user, json={
        "route_id": second_id, "label": "Clean trip to campus", "preference": "cleanest",
    })
    assert saved.status_code == 201
    assert saved.json()["route_id"] == second_id
    assert len(api_client.get("/saved-routes", headers=user).json()) == 1
    assert api_client.delete(f"/routes/{second_id}", headers=admin).status_code == 409


def test_route_edit_and_delete_requires_admin(api_client, auth_headers, station_ids):
    admin = auth_headers["admin"]
    user = auth_headers["user"]
    route = api_client.post("/routes", headers=admin, json={
        "start": "Center", "end": "Park", "distance_km": 3,
        "duration_min": 11, "station_id": station_ids[0],
    })
    assert route.status_code == 201
    route_id = route.json()["id"]
    assert api_client.patch(f"/routes/{route_id}", headers=user, json={"duration_min": 9}).status_code == 403
    updated = api_client.patch(f"/routes/{route_id}", headers=admin, json={"duration_min": 9})
    assert updated.status_code == 200
    assert updated.json()["duration_min"] == 9
    assert api_client.delete(f"/routes/{route_id}", headers=admin).status_code == 204
