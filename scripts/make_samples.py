"""Create the two small samples in backend/samples. The third sample is data/complaints.parquet itself.

Usage: python scripts/make_samples.py path/to/bike.csv
bike.csv is the cleaned daily version of the UCI Bike Sharing data, by Fanaee-T and Gama, CC BY 4.0.
"""

import sys
from pathlib import Path

import numpy as np
import pandas as pd

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "backend" / "samples"


def bikes(path: str) -> pd.DataFrame:
    """Daily bike rentals in Washington, D.C., 2011 and 2012. The counts of casual and registered riders add up to the target, so they are left out."""
    d = pd.read_csv(path).rename(
        columns={
            "dteday": "date",
            "hum": "humidity",
            "windspeed": "wind_speed",
            "temp": "temperature_c",
            "workday": "working_day",
            "cnt_2d_bfr": "rentals_2_days_ago",
            "cnt": "rentals",
        }
    )
    return d[
        [
            "date",
            "season",
            "weekday",
            "holiday",
            "working_day",
            "weather",
            "temperature_c",
            "humidity",
            "wind_speed",
            "days_since_2011",
            "rentals_2_days_ago",
            "rentals",
        ]
    ].round(2)


def loans(n: int = 15_000) -> pd.DataFrame:
    """Invented loans with planted changes. From July 2025 on:
    - a new app replaces most other channels. Before, few people used the app and they were riskier. Now everybody does, so channel and app_sessions mean nothing any more.
    - the credit bureau moves its scale: bureau_points rises by 60 points although nobody became safer.
    - salaries rise a little. Income still means the same.
    - everything else stays as it was.
    """
    r = np.random.default_rng(11)
    day = np.sort(r.integers(0, 1096, n))
    date = pd.Timestamp("2023-07-01") + pd.to_timedelta(day, unit="D")
    new = date >= "2025-07-01"
    safe = r.normal(0, 1, n)  # hidden: how reliable the customer is
    income = np.exp(r.normal(7.9, 0.42, n) + 0.16 * safe) * np.where(new, 1.06, 1)
    debt = np.clip(r.beta(2, 4, n) - 0.05 * safe, 0.01, 0.95)
    amount = np.round(income * r.uniform(1.5, 9, n), -2)
    points = 640 + 42 * safe + r.normal(0, 30, n) + np.where(new, 60, 0)
    late = r.poisson(np.exp(-0.9 - 0.55 * safe))
    app = r.random(n) < np.where(new, 0.72, 0.09)
    channel = np.where(app, "app", r.choice(["branch", "website", "partner"], n, p=[0.45, 0.4, 0.15]))
    sessions = r.poisson(np.where(app, 12, 1.2))
    z = -2.4 + np.where(app & ~new, 1.0, 0) - 0.75 * safe + 2.4 * (debt - 0.33) + 0.13 * (amount / income - 5) + 0.28 * late
    return pd.DataFrame(
        {
            "applied_on": date.strftime("%Y-%m-%d"),
            "loan_id": np.arange(n) + 50_001,
            "age": np.clip(r.normal(41, 12, n), 19, 80).round(),
            "monthly_income": income.round(-1),
            "loan_amount": amount,
            "debt_ratio": debt.round(3),
            "late_payments": late,
            "bureau_points": points.round(),
            "app_sessions": sessions,
            "channel": channel,
            "region": r.choice(["North", "South", "East", "West"], n),
            "defaulted": np.where(r.random(n) < 1 / (1 + np.exp(-z)), "Yes", "No"),
        }
    )


if __name__ == "__main__":
    OUT.mkdir(exist_ok=True)
    made = {"loans": loans()}
    if len(sys.argv) > 1:
        made["bikes"] = bikes(sys.argv[1])
    for name, d in made.items():
        d.to_csv(OUT / f"{name}.csv", index=False)
        print(f"{name}: {d.shape[0]:,} rows, {d.shape[1]} columns")
