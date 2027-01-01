"""The bank complaints study, a check with other dates, and a test of the drift alarm. Takes some minutes.

python -m driftradar.case_study.run
"""

from __future__ import annotations

import json
import time

import numpy as np
import pandas as pd

from ..config import CASE_STUDY_FILE, ROOT
from ..engine import drift
from ..engine.data import read_table
from ..engine.scan import run_scan

DATA = ROOT / "data" / "complaints.parquet"
TRAIN_END, TEST_START = "2023-08-01", "2026-01-01"
OTHER_DATES = [
    ("2021-01-01", "2023-01-01"),
    ("2021-01-01", "2026-01-01"),
    ("2022-01-01", "2024-01-01"),
    ("2022-01-01", "2026-01-01"),
    ("2023-08-01", "2025-06-01"),
    ("2024-01-01", "2026-01-01"),
]


def alarms(d: pd.DataFrame, repeats: int = 40) -> list[dict]:
    """Mix up the dates, so nothing can have drifted. How many features are still reported?"""
    r, out = np.random.default_rng(5), []
    cols = [c for c in d if c not in {"date_received", "got_money_back"}]
    for n in (500, 2000, 10_000):
        v = []
        for _ in range(repeats):
            i = r.choice(len(d), 2 * n, replace=False)
            for c in cols:
                rule = drift.Ruler(d[c].iloc[i[:n]])
                v.append(drift.psi(rule.base, rule.count(d[c].iloc[i[n:]])))
        v = np.array(v)
        out.append({"rows": n, "tests": len(v), "moving": int((v >= drift.MOVING).sum()), "drifted": int((v >= drift.DRIFTED).sum())})
    return out


def planted(repeats: int = 200) -> list[dict]:
    """Move a normal feature by a known amount. How often is it reported?"""
    r, out = np.random.default_rng(6), []
    for shift in (0.0, 0.2, 0.4, 0.6, 0.8):
        v = []
        for _ in range(repeats):
            a, b = pd.Series(r.normal(size=2000)), pd.Series(r.normal(shift, 1, 2000))
            rule = drift.Ruler(a)
            v.append(drift.psi(rule.base, rule.count(b)))
        v = np.array(v)
        out.append(
            {
                "shift": shift,
                "psi": round(float(v.mean()), 3),
                "moving": round(float((v >= drift.MOVING).mean()), 3),
                "drifted": round(float((v >= drift.DRIFTED).mean()), 3),
            }
        )
    return out


def main() -> None:
    start = time.time()
    d = read_table(DATA.name, DATA.read_bytes())
    result = run_scan(d, "got_money_back", "date_received", TRAIN_END, TEST_START)
    print(result["score"], result["advice"])
    others = []
    for a, b in OTHER_DATES:
        end = str((pd.Timestamp(b) + pd.DateOffset(years=1) - pd.Timedelta(days=1)).date())
        r = run_scan(d, "got_money_back", "date_received", a, b, end)
        v = {x["id"]: x for x in r["versions"]}
        others.append(
            {
                "train_end": a,
                "from": r["future"]["from"],
                "to": r["future"]["to"],
                "past": r["score"]["past"]["score"],
                "drop": r["plan"]["drop"],
                **{k: {x: v[k][x] for x in ("score", "gain", "gain_low", "gain_high")} for k in ("all", "plan", "strict", "fresh") if k in v},
            }
        )
        print(
            a, b, others[-1]["past"], {k: others[-1][k]["score"] for k in ("all", "plan", "strict", "fresh") if k in others[-1]}, others[-1]["plan"]
        )
    a, p = alarms(d), planted()
    print(a, p)
    mix = d.groupby(d["date_received"].dt.to_period("Q")).product_group.value_counts(normalize=True).unstack().fillna(0)
    CASE_STUDY_FILE.write_text(
        json.dumps(
            {
                "result": result,
                "others": others,
                "alarms": a,
                "planted": p,
                "mix": {"labels": [str(i) for i in mix.index], "series": {c: [round(float(v), 4) for v in mix[c]] for c in mix}},
            },
            allow_nan=False,
        ),
        encoding="utf-8",
    )
    print(f"Saved in {time.time() - start:.0f} seconds")


if __name__ == "__main__":
    main()
