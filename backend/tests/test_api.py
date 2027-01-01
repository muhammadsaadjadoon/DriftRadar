import io
import time

import pytest
from fastapi.testclient import TestClient

from driftradar.api import app
from driftradar.config import SAMPLES

H = {"X-DriftRadar": "1"}
PASSWORD = "a-long-test-password"


@pytest.fixture()
def client():
    with TestClient(app, headers=H) as c:
        yield c


def account(c, email):
    r = c.post("/api/auth/register", json={"name": "Test", "email": email, "password": PASSWORD})
    assert r.status_code == 201, r.text
    return r.json()["user"]


def scan(c, sample="bikes"):
    d = c.post(f"/api/datasets/sample/{sample}").json()
    s = {k: d["suggested"].get(k) for k in ("target", "time", "train_end", "test_start")}
    a = c.post("/api/scans", json={"dataset_id": d["id"], "name": "First", **s}).json()
    return wait(c, a["id"])


def wait(c, i):
    for _ in range(900):
        r = c.get(f"/api/scans/{i}").json()
        if r["status"] != "running":
            return r
        time.sleep(0.1)
    raise AssertionError("scan did not finish")


def test_accounts(client):
    u = account(client, "A@Example.com")
    assert u["email"] == "a@example.com" and "password" not in u
    assert client.post("/api/auth/register", json={"name": "B", "email": "a@example.com", "password": PASSWORD}).status_code == 409
    client.post("/api/auth/logout")
    assert client.get("/api/me").json()["user"] is None and client.get("/api/scans").status_code == 401
    assert client.post("/api/auth/login", json={"email": "a@example.com", "password": "wrong"}).status_code == 401
    assert client.post("/api/auth/login", json={"email": "a@example.com", "password": PASSWORD}).status_code == 200
    assert client.post("/api/me/password", json={"current": "bad", "new": PASSWORD + "2"}).status_code == 422
    assert client.post("/api/me/password", json={"current": PASSWORD, "new": PASSWORD + "2"}).status_code == 204
    assert client.get("/api/me").json()["user"]["name"] == "Test"
    assert client.post("/api/me/delete", json={"password": PASSWORD + "2"}).status_code == 204
    assert client.get("/api/me").json()["user"] is None


def test_login_is_slowed_down(client):
    codes = [client.post("/api/auth/login", json={"email": "x@example.com", "password": "n"}).status_code for _ in range(10)]
    assert codes[:8] == [401] * 8 and codes[-1] == 429


def test_other_websites_cannot_send_changes(client):
    assert client.post("/api/auth/guest", headers={"X-DriftRadar": ""}).status_code == 403


def test_whole_scan(client):
    client.post("/api/auth/guest")
    r = scan(client)
    i = r["id"]
    assert r["status"] == "done" and r["summary"]["state"] == "failing" and len(r["summary"]["line"]) == 24 and r["checks"] == []
    assert client.patch(f"/api/scans/{i}", json={"name": " New name "}).json() == {"name": "New name"}
    table = client.get(f"/api/scans/{i}/features.csv").text.strip().split("\n")
    assert table[0].startswith("feature,psi") and len(table) == 11
    assert "rentals_2_days_ago" in client.get(f"/api/scans/{i}/retrain.py").text
    raw = (SAMPLES / "bikes.csv").read_bytes()
    c = client.post(f"/api/scans/{i}/checks", files={"file": ("new.csv", io.BytesIO(raw))}).json()
    assert c["rows"] == 366 and c["score"]["rows"] == 366 and client.get(f"/api/scans/{i}").json()["checks"][0]["id"] == c["id"]
    assert client.delete(f"/api/scans/{i}/checks/{c['id']}").status_code == 204
    again = client.post(f"/api/scans/{i}/rerun", json={"target": "rentals", "time": "date", "train_end": "2012-04-01"})
    assert again.status_code == 200 and wait(client, i)["result"]["history"]["to"] == "2012-03-31"
    # The guest creates an account and keeps the work.
    account(client, "guest@example.com")
    assert [a["name"] for a in client.get("/api/scans").json()] == ["New name"]
    assert client.delete(f"/api/scans/{i}").status_code == 204 and client.get("/api/scans").json() == []


def test_people_cannot_see_each_other(client):
    account(client, "one@example.com")
    i = scan(client)["id"]
    with TestClient(app, headers=H) as other:
        account(other, "two@example.com")
        f = {"file": ("n.csv", io.BytesIO(b"a,b\n1,2"))}
        for call in (
            other.get(f"/api/scans/{i}"),
            other.delete(f"/api/scans/{i}"),
            other.get(f"/api/scans/{i}/features.csv"),
            other.get(f"/api/scans/{i}/retrain.py"),
            other.post(f"/api/scans/{i}/checks", files=f),
            other.delete(f"/api/scans/{i}/checks/x"),
            other.patch(f"/api/scans/{i}", json={"name": "x"}),
            other.post(f"/api/scans/{i}/rerun"),
        ):
            assert call.status_code == 404
    assert client.get(f"/api/scans/{i}").status_code == 200


def test_failed_scan_explains_itself(client):
    client.post("/api/auth/guest")
    raw = "day,x,y\n" + "\n".join(f"2024-{1 + i // 40:02d}-{1 + i % 28:02d},{i % 7},{i % 2}" for i in range(450))
    d = client.post("/api/datasets", files={"file": ("../../t.csv", io.BytesIO(raw.encode()))}).json()
    assert d["name"] == "t.csv"
    a = client.post("/api/scans", json={"dataset_id": d["id"], "name": "Early", "target": "y", "time": "day", "train_end": "2024-01-02"}).json()
    r = wait(client, a["id"])
    assert r["status"] == "failed" and "Move the date" in r["step"]
    assert client.get(f"/api/scans/{a['id']}/retrain.py").status_code == 409
    assert client.post("/api/datasets", files={"file": ("a.csv", io.BytesIO(b"a,b\n1,2\n"))}).status_code == 422


def test_avatar(client):
    client.post("/api/auth/guest")
    assert client.patch("/api/me", json={"avatar": "data:image/svg+xml;base64,PHN2Zz4="}).status_code == 422
    assert client.patch("/api/me", json={"avatar": "data:image/png;base64,iVBORw0KGgo="}).status_code == 200


def test_case_study(client):
    c = client.get("/api/case-study").json()
    r, v = c["result"], {x["id"]: x for x in c["result"]["versions"]}
    assert r["rows"] == 150_000 and r["score"]["high"] < 0 and v["plan"]["gain_low"] > 0 and v["strict"]["gain_high"] < 0
    assert all(a["drifted"] == 0 for a in c["alarms"])
    assert client.get("/api/nothing").status_code == 404
