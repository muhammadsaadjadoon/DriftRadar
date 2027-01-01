"""Write a script that retrains the model with the stable features, without the app."""

from __future__ import annotations

SCRIPT = '''"""Retrain on the stable features of {data}. Made with DriftRadar.

Put this file next to your data and run:
    pip install pandas pyarrow openpyxl scikit-learn joblib
    python retrain.py

It measures how far every feature moved, compares the old model with the stable one
on the test period, and saves the stable model as stable_model.joblib.
"""
import re

import joblib
import numpy as np
import pandas as pd
from sklearn.compose import make_column_transformer
from sklearn.ensemble import {kind}
from sklearn.metrics import {metric}
from sklearn.pipeline import make_pipeline
from sklearn.preprocessing import OrdinalEncoder

DATA_FILE = {data!r}
TARGET = {target!r}
TIME = {time!r}
TRAIN_END = {train_end!r}   # training uses rows before this day
TEST_START = {test_start!r}  # testing uses rows from this day on
TEST_END = {test_end!r}
CLASSES = {classes!r}

KEEP = [
{keep}
]
# Dropped, with the reason from the report
DROP = {{
{drop}
}}
TEXT = {text!r}
DAYS = {days!r}  # dates, used as days from the date of the row


def load(path):
    empty = ["", "NA", "N/A", "n/a", "#N/A", "NaN", "nan", "null", "NULL", "<NA>", "#NA", "?"]
    if path.lower().endswith((".parquet", ".pq")):
        df = pd.read_parquet(path)
    elif path.lower().endswith((".xlsx", ".xlsm")):
        df = pd.read_excel(path, keep_default_na=False, na_values=empty)
    else:
        with open(path, encoding="utf-8-sig", errors="replace") as f:
            header = re.sub(r'"[^"]*"', "", f.readline())
        df = pd.read_csv(path, sep=max(",;\\t|", key=header.count), encoding_errors="replace", low_memory=False, keep_default_na=False, na_values=empty)
    df.columns = [str(c).strip() for c in df.columns]
    year = pd.api.types.is_numeric_dtype(df[TIME])
    df[TIME] = pd.to_datetime(df[TIME].astype("Int64").astype(str) if year else df[TIME], errors="coerce", format="%Y" if year else "mixed", utc=True).dt.tz_localize(None)
    df = df[df[TIME].notna() & df[TARGET].notna()].sort_values(TIME, kind="stable").reset_index(drop=True)
    for c in TEXT:
        df[c] = df[c].map(lambda v: str(v).strip(), na_action="ignore").astype(object)
    for c in DAYS:
        df[c] = (pd.to_datetime(df[c], errors="coerce", format="mixed", utc=True).dt.tz_localize(None) - df[TIME]).dt.total_seconds() / 86400
    if CLASSES:
        name = df[TARGET].map(lambda v: str(int(v)) if isinstance(v, (float, np.floating)) and float(v).is_integer() else str(v).strip())
        df[TARGET] = name.map({{c: i for i, c in enumerate(CLASSES)}})
        df = df[df[TARGET].notna()].reset_index(drop=True)
    return df


def psi(old, new, text):
    """Population stability index. Below 0.1 is stable, above 0.25 has drifted."""
    if text:
        top = old.value_counts().index[:20]
        place = lambda s: s.where(s.isin(top), "other").fillna("empty")
        a, b = place(old).value_counts(), place(new).value_counts()
        names = a.index.union(b.index)
        a, b = a.reindex(names, fill_value=0).to_numpy(), b.reindex(names, fill_value=0).to_numpy()
    else:
        edges = np.unique(np.nanquantile(old, np.linspace(0.1, 0.9, 9)))
        place = lambda s: np.bincount(np.where(s.isna(), len(edges) + 1, np.searchsorted(edges, s.fillna(0))), minlength=len(edges) + 2)
        a, b = place(old), place(new)
    used = a + b > 0
    p, q = (a[used] + 0.5) / (a.sum() + 0.5 * used.sum()), (b[used] + 0.5) / (b.sum() + 0.5 * used.sum())
    return float(((q - p) * np.log(q / p)).sum())


def train(rows, columns):
    text = [c for c in columns if c in TEXT]
    encode = make_column_transformer(
        (OrdinalEncoder(handle_unknown="use_encoded_value", unknown_value=-1, encoded_missing_value=np.nan, max_categories=120), text), remainder="passthrough")
    trees = {kind}(max_iter=120, learning_rate=0.08, random_state=42, early_stopping=False, categorical_features=list(range(len(text))) or None)
    return make_pipeline(encode, trees).fit(rows[columns], rows[TARGET])


def score(model, rows, columns):
{score}


if __name__ == "__main__":
    table = load(DATA_FILE)
    train_rows = table[table[TIME] < TRAIN_END]
    test_rows = table[table[TIME] >= TEST_START]
    if TEST_END:
        test_rows = test_rows[test_rows[TIME] < pd.Timestamp(TEST_END) + pd.Timedelta(days=1)]
    print(f"{{len(train_rows):,}} rows to train, {{len(test_rows):,}} rows to test\\n")
    columns = KEEP + list(DROP)
    for c in columns:
        print(f"{{c:<32}} PSI {{psi(train_rows[c], test_rows[c], c in TEXT):6.3f}}   {{'dropped' if c in DROP else 'kept'}}")
    old, new = train(train_rows, columns), train(train_rows, KEEP)
    print(f"\\n{{'Original model':<20}} {name} {{score(old, test_rows, columns):.3f}}")
    print(f"{{'Stable features':<20}} {name} {{score(new, test_rows, KEEP):.3f}}")
    joblib.dump({{"model": new, "columns": KEEP}}, "stable_model.joblib")
    print("\\nSaved stable_model.joblib")
'''

SCORES = {
    "regression": ("HistGradientBoostingRegressor", "r2_score", "R2", "    return r2_score(rows[TARGET], model.predict(rows[columns]))"),
    "binary": (
        "HistGradientBoostingClassifier",
        "roc_auc_score",
        "AUC",
        "    return roc_auc_score(rows[TARGET], model.predict_proba(rows[columns])[:, 1])",
    ),
    "multiclass": (
        "HistGradientBoostingClassifier",
        "roc_auc_score",
        "AUC",
        "    chance = model.predict_proba(rows[columns])\n    return np.mean([roc_auc_score(rows[TARGET] == k, chance[:, i]) for i, k in enumerate(model.classes_) if rows[TARGET].eq(k).any()])",
    ),
}


def write_script(result: dict, setup: dict, file_name: str) -> str:
    kind, metric, name, score = SCORES[result["task"]]
    f = {x["name"]: x for x in result["features"]}
    return SCRIPT.format(
        data=file_name,
        kind=kind,
        metric=metric,
        name=name,
        score=score,
        target=result["target"],
        time=result["time"],
        train_end=setup["train_end"],
        test_start=setup.get("test_start") or setup["train_end"],
        test_end=setup.get("test_end"),
        classes=result["classes"],
        keep="\n".join(f"    {c!r}," for c in result["plan"]["keep"]),
        drop="\n".join(f"    {c!r}: {f[c]['reason']!r}," for c in result["plan"]["drop"]),
        text=[x["name"] for x in result["features"] if x["kind"] == "text"],
        days=[x["name"] for x in result["features"] if x.get("from_date")],
    )
