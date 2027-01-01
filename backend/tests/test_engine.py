import io
import subprocess
import sys

import numpy as np
import pandas as pd
import pytest
from sklearn.metrics import r2_score, roc_auc_score

from driftradar.config import SAMPLES
from driftradar.engine import drift
from driftradar.engine.codegen import write_script
from driftradar.engine.data import DataError, build, describe, read_table
from driftradar.engine.model import auc, score
from driftradar.engine.scan import check_batch, run_scan


def sample(name):
    return read_table(f"{name}.csv", (SAMPLES / f"{name}.csv").read_bytes())


@pytest.fixture(scope="module")
def loans():
    df = sample("loans")
    return df, run_scan(df, "defaulted", "applied_on", "2025-07-01")


@pytest.fixture(scope="module")
def bikes():
    df = sample("bikes")
    return df, run_scan(df, "rentals", "date", "2012-01-01")


def test_scores_match_scikit_learn():
    r = np.random.default_rng(0)
    y, p = r.integers(0, 2, 500).astype(float), np.round(r.random(500), 1)
    w = r.integers(0, 4, 500).astype(float)
    assert auc(y, p) == pytest.approx(roc_auc_score(y, p))
    assert auc(y, p, w) == pytest.approx(roc_auc_score(y, p, sample_weight=w))
    z, q = r.normal(size=300), r.normal(size=300)
    assert score("regression", z, q, w[:300]) == pytest.approx(r2_score(z, q, sample_weight=w[:300]))


def test_psi_by_hand():
    """Half and half becomes one and three quarters: (0.25 - 0.5) ln(0.5) + (0.75 - 0.5) ln(1.5) = 0.2747."""
    big = 1_000_000
    assert drift.psi(np.array([0.5, 0.5]) * big, np.array([0.25, 0.75]) * big) == pytest.approx(0.2747, abs=1e-3)


def test_nothing_is_reported_when_nothing_changed():
    r = np.random.default_rng(1)
    for n in (300, 3000):
        for _ in range(60):
            a, b = pd.Series(r.normal(size=n)), pd.Series(r.normal(size=n))
            rule = drift.Ruler(a)
            assert drift.psi(rule.base, rule.count(b)) < drift.MOVING


def test_new_values_and_empty_cells_count_as_drift():
    a, b = pd.Series(["x", "y"] * 200, dtype=object), pd.Series(["x", "z"] * 200, dtype=object)
    rule = drift.Ruler(a)
    assert drift.psi(rule.base, rule.count(b)) > drift.DRIFTED
    c = pd.Series(np.r_[np.arange(200.0), np.full(200, np.nan)])
    rule = drift.Ruler(pd.Series(np.arange(400.0)))
    assert drift.psi(rule.base, rule.count(c)) > drift.DRIFTED


def test_many_different_names_do_not_raise_an_alarm():
    """Names that appear once or twice, such as companies. New ones always turn up, even when nothing changed."""
    r = np.random.default_rng(2)
    for n in (500, 5000):
        for _ in range(20):
            a, b = (pd.Series([f"c{k}" for k in r.zipf(1.5, n)], dtype=object) for _ in range(2))
            rule = drift.Ruler(a)
            assert drift.psi(rule.base, rule.count(b)) < drift.MOVING


def test_holm():
    assert drift.holm([0.01, 0.04, 0.03]) == pytest.approx([0.03, 0.06, 0.06])


def test_planted_drift_is_found(loans):
    _, r = loans
    level = {x["name"]: x["level"] for x in r["features"]}
    assert {k for k, v in level.items() if v == "drifted"} == {"channel", "app_sessions", "bureau_points"}
    action = {x["name"]: x["action"] for x in r["features"]}
    assert action["bureau_points"] == "watch" and action["app_sessions"] == "drop" and action["debt_ratio"] == "keep"
    assert r["plan"]["drop"] == ["channel", "app_sessions"] and [s["name"] for s in r["skipped"]] == ["loan_id"]
    assert r["apart"]["auc"] > 0.8 and set(r["apart"]["by"][:2]) <= {"channel", "app_sessions", "bureau_points"}


def test_plan_never_looks_at_future_results(loans):
    """Turn every result in the test period around. The plan has to stay the same."""
    df, r = loans
    other = df.copy()
    late = pd.to_datetime(other.applied_on) >= "2025-07-01"
    other.loc[late, "defaulted"] = other.loc[late, "defaulted"].map({"Yes": "No", "No": "Yes"})
    again = run_scan(other, "defaulted", "applied_on", "2025-07-01")
    assert again["plan"] == r["plan"] and again["score"]["future"]["score"] < 0.5


def test_bikes_need_new_labels(bikes):
    _, r = bikes
    assert r["health"]["state"] == "failing" and r["advice"]["do"] == "labels"
    v = {x["id"]: x["score"] for x in r["versions"]}
    assert r["score"]["past"]["score"] > 0.8 and v["all"] < 0 and v["fresh"] > 0.7


def test_steady_data_stays_steady():
    r = np.random.default_rng(4)
    n = 3000
    x = r.normal(size=n)
    d = pd.DataFrame(
        {"day": pd.date_range("2024-01-01", periods=n, freq="6h"), "x": x, "z": r.normal(size=n), "y": (x + r.normal(size=n) > 0).astype(int)}
    )
    s = run_scan(read_table("d.csv", d.to_csv(index=False).encode()), "y", "day", "2025-01-01")
    assert s["health"]["state"] == "steady" and not s["plan"]["drop"] and s["advice"]["do"] == "nothing"
    assert 0.4 < s["apart"]["auc"] < 0.6


def test_periods_cover_history_gap_and_future():
    d = sample("loans")
    s = run_scan(d, "defaulted", "applied_on", "2025-01-01", "2025-07-01", "2026-03-31")
    zones = [p["zone"] for p in s["periods"]]
    assert zones == sorted(zones, key=["history", "gap", "future"].index) and set(zones) == {"history", "gap", "future"}
    assert s["future"]["from"] >= "2025-07-01" and s["future"]["to"] <= "2026-03-31" and s["history"]["to"] < "2025-01-01"


def test_many_classes_and_dates():
    r = np.random.default_rng(3)
    n = 1500
    x = r.normal(size=n)
    day = pd.Series(pd.date_range("2023-01-01", periods=n, freq="12h"))
    d = pd.DataFrame(
        {
            "day": day.astype(str),
            "joined": (day - pd.to_timedelta(r.integers(1, 400, n), unit="D")).dt.date.astype(str),
            "x": x,
            "flag": r.random(n) > 0.5,
            "empty_later": np.where(np.arange(n) < 900, x, np.nan),
            "y": np.digitize(x + r.normal(0, 0.5, n), [-0.5, 0.5]),
        }
    )
    d["y"] = d.y.map({0: "low", 1: "mid", 2: "high"})
    s = run_scan(read_table("d.csv", d.to_csv(index=False).encode()), "y", "day", "2024-06-01")
    f = {x["name"]: x for x in s["features"]}
    assert s["task"] == "multiclass" and f["joined"]["level"] == "stable" and f["joined"]["from_date"] and f["empty_later"]["level"] == "drifted"
    assert "Empty cells went from" in f["empty_later"]["reason"]


def test_check_new_data(loans):
    df, r = loans
    setup = {"target": "defaulted", "time": "applied_on", "train_end": "2025-07-01", "test_start": None, "test_end": None}
    old = df[pd.to_datetime(df.applied_on) < "2024-01-01"]
    with pytest.raises(DataError, match="training period"):
        check_batch(df, setup, r, old.reset_index(drop=True))
    c = check_batch(df, setup, r, df)
    assert (
        c["rows"] == 5000
        and c["old"] == 10_000
        and c["score"]["score"] == pytest.approx({v["id"]: v["score"] for v in r["versions"]}["plan"], abs=1e-3)
    )
    assert {x["name"]: x["psi"] for x in c["features"]} == {x["name"]: x["psi"] for x in r["features"]}
    new = df[pd.to_datetime(df.applied_on) >= "2026-01-01"].drop(columns=["defaulted", "age"]).assign(extra=1).reset_index(drop=True)
    c = check_batch(df, setup, r, new)
    assert c["score"] is None and c["lost"] == ["age"] and c["extra"] == ["extra"]
    assert {x["name"] for x in c["features"] if x["level"] == "drifted"} == {"age", "channel", "app_sessions", "bureau_points"}
    with pytest.raises(DataError, match="none of the features"):
        check_batch(df, setup, r, pd.DataFrame({"foo": range(50), "bar": range(50)}))


@pytest.mark.parametrize("name", ["loans", "bikes"])
def test_downloaded_script_runs_and_agrees(name, request, tmp_path):
    _, r = request.getfixturevalue(name)
    setup = {"train_end": "2025-07-01" if name == "loans" else "2012-01-01"}
    (tmp_path / "data.csv").write_bytes((SAMPLES / f"{name}.csv").read_bytes())
    (tmp_path / "retrain.py").write_text(write_script(r, setup, "data.csv"), encoding="utf-8")
    done = subprocess.run([sys.executable, "retrain.py"], cwd=tmp_path, capture_output=True, text=True)
    assert done.returncode == 0, done.stderr
    lines = [x for x in done.stdout.splitlines() if x.startswith(("Original", "Stable"))]
    v = {x["id"]: x["score"] for x in r["versions"]}
    assert float(lines[0].split()[-1]) == pytest.approx(v["all"], abs=0.03 if name == "loans" else 0.2)
    assert float(lines[1].split()[-1]) == pytest.approx(v["plan"], abs=0.03 if name == "loans" else 0.2)
    assert (tmp_path / "stable_model.joblib").exists()


def test_setup_mistakes_are_explained():
    d = sample("loans")
    for kw, text in [
        (dict(target="nope", time="applied_on", train_end="2025-07-01"), "not in this file"),
        (dict(target="defaulted", time="region", train_end="2025-07-01"), "does not contain dates"),
        (dict(target="defaulted", time="applied_on", train_end="2023-07-02"), "before the training end"),
        (dict(target="defaulted", time="applied_on", train_end="2026-06-30"), "in the test period"),
        (dict(target="defaulted", time="applied_on", train_end="2025-07-01", test_start="2024-01-01"), "cannot start before"),
    ]:
        with pytest.raises(DataError, match=text):
            run_scan(d, **kw)


def test_reading_files():
    for raw in (b"", b"a,b\n1,2\n", b"\x00\x01"):
        with pytest.raises(DataError):
            read_table("x.csv", raw)
    d = pd.DataFrame({"when": pd.date_range("2024-01-01", periods=500).astype(str), "v": np.arange(500.0), "churn": ["Yes", "No"] * 250})
    for sep in ",;\t|":
        i = describe(read_table("x.csv", d.to_csv(index=False, sep=sep).encode()))
        assert i["suggested"] == {"target": "churn", "time": "when"} and sum(i["times"]["when"]["rows"]) == 500
    b = io.BytesIO()
    d.to_excel(b, index=False)
    assert len(build(read_table("x.xlsx", b.getvalue()), "churn", "when").y) == 500
