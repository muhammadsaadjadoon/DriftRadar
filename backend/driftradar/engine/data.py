"""Read the user's file and turn it into features with a date."""

from __future__ import annotations

import io
import re
import warnings
from dataclasses import dataclass
from pathlib import Path

import numpy as np
import pandas as pd

from ..config import MAX_COLUMNS


class DataError(ValueError):
    """A problem the user can fix. The message is shown as it is."""


EMPTY = ["", "NA", "N/A", "n/a", "#N/A", "NaN", "nan", "null", "NULL", "<NA>", "#NA", "?"]
POSITIVE = {"1", "yes", "true", "y", "t", "positive", "fraud", "default", "churn", "churned"}
TARGET_NAME = re.compile(r"target|label|^y$|churn|default|fraud|got_|^is_|^has_|left_|price|sales?$|cnt$|demand|rentals|late", re.I)
ID_NAME = re.compile(r"(^|[_ ])(id|uuid|guid|index|instant|row|key|number|no)$", re.I)


def read_table(name: str, raw: bytes, least: int = 400) -> pd.DataFrame:
    if not raw.strip():
        raise DataError("The file is empty.")
    ext = Path(name).suffix.lower()
    try:
        if ext in {".parquet", ".pq"}:
            df = pd.read_parquet(io.BytesIO(raw))
        elif ext in {".xlsx", ".xlsm"}:
            df = pd.read_excel(io.BytesIO(raw), keep_default_na=False, na_values=EMPTY)
        elif ext in {".csv", ".tsv", ".txt", ""}:
            df = _read_text(raw)
        else:
            raise DataError(f"Files of type {ext} are not supported. Use CSV, Excel (.xlsx) or Parquet.")
    except DataError:
        raise
    except Exception as e:
        raise DataError("This file could not be read. Open it, save it again and retry.") from e
    return _tidy(df, least)


def _read_text(raw: bytes) -> pd.DataFrame:
    if b"\x00" in raw[:4096]:
        raise DataError("This does not look like a CSV file. Export your table as CSV and try again.")
    try:
        text = raw.decode("utf-8-sig")
    except UnicodeDecodeError:
        text = raw.decode("cp1252", errors="replace")
    header = re.sub(r'"[^"]*"', "", text.split("\n", 1)[0])
    try:
        return pd.read_csv(io.StringIO(text), sep=max(",;\t|", key=header.count), low_memory=False, keep_default_na=False, na_values=EMPTY)
    except (pd.errors.ParserError, pd.errors.EmptyDataError) as e:
        raise DataError("The rows do not line up with the header. Check for missing quotes or commas.") from e


def _tidy(df: pd.DataFrame, least: int) -> pd.DataFrame:
    df = df.copy()
    df.columns = [str(c).strip() or f"column_{i + 1}" for i, c in enumerate(df.columns)]
    dup = df.columns[df.columns.duplicated()]
    if len(dup):
        raise DataError(f"Two columns have the same name: {dup[0]}. Rename one of them.")
    df = df.dropna(axis=1, how="all").dropna(axis=0, how="all").reset_index(drop=True)
    if df.shape[1] < 2:
        raise DataError("The file needs at least two columns.")
    if df.shape[1] > MAX_COLUMNS:
        raise DataError(f"The file has {df.shape[1]} columns. The limit is {MAX_COLUMNS}.")
    if len(df) < least:
        raise DataError(f"The file has {len(df)} row{'' if len(df) == 1 else 's'}. At least {least} are needed.")
    for c in df.columns:
        s = df[c]
        if isinstance(s.dtype, pd.DatetimeTZDtype):
            df[c] = s.dt.tz_convert("UTC").dt.tz_localize(None)
        elif pd.api.types.is_bool_dtype(s):
            df[c] = s.map({True: "True", False: "False"}).astype(object).where(s.notna(), None)
        elif pd.api.types.is_numeric_dtype(s):
            df[c] = (
                pd.to_numeric(s).astype("float64").replace([np.inf, -np.inf], np.nan)
                if pd.api.types.is_extension_array_dtype(s) or pd.api.types.is_float_dtype(s)
                else s
            )
        elif not pd.api.types.is_datetime64_any_dtype(s):
            df[c] = s.astype(object).where(s.notna(), None).map(lambda x: x if x is None else str(x).strip() or None).astype(object)
    return df


def is_number(s: pd.Series) -> bool:
    return pd.api.types.is_numeric_dtype(s)


def to_time(s: pd.Series) -> pd.Series:
    if pd.api.types.is_datetime64_any_dtype(s):
        return s
    if is_number(s):  # a plain year, such as 2019
        ok = s.dropna().between(1900, 2200).all() and (s.dropna() % 1 == 0).all()
        return pd.to_datetime(s.astype("Int64").astype(str), format="%Y", errors="coerce") if ok else pd.Series(pd.NaT, index=s.index)
    with warnings.catch_warnings():
        warnings.simplefilter("ignore")
        return pd.to_datetime(s, errors="coerce", format="mixed", utc=True).dt.tz_localize(None)


def looks_like_time(s: pd.Series) -> bool:
    if pd.api.types.is_datetime64_any_dtype(s):
        return True
    if is_number(s):
        return bool(re.search(r"year", str(s.name), re.I)) and to_time(s).notna().mean() > 0.95
    v = s.dropna().head(300)
    return len(v) > 0 and v.str.contains(r"\d{1,4}[-/. ]\w{1,9}[-/. ]\d{1,4}", regex=True).mean() > 0.9 and to_time(v).notna().mean() > 0.95


def describe(df: pd.DataFrame) -> dict:
    """Everything the setup screen needs, including how many rows fall in each month."""
    cols, times = [], {}
    for c in df.columns:
        s, n = df[c], int(df[c].nunique())
        when = bool(looks_like_time(s))
        number = is_number(s)
        cols.append(
            {
                "name": c,
                "kind": "date" if when and not number else "number" if number else "text",
                "unique": n,
                "missing_pct": round(float(s.isna().mean() * 100), 1),
                "can_be_target": bool((2 <= n <= 20 and not when) or (number and n > 20)),
                "can_be_time": when and n >= 6,
            }
        )
        if when and n >= 6:
            times[c] = _calendar(to_time(s))
    head = df.head(5).astype(object).where(df.head(5).notna(), None)
    preview = [[_cell(v) for v in row] for row in head.itertuples(index=False)]
    ranked = sorted((c for c in cols if c["can_be_target"]), key=lambda c: (not TARGET_NAME.search(c["name"]), c["unique"] != 2, -cols.index(c)))
    return {
        "rows": len(df),
        "columns": cols,
        "preview": preview,
        "times": times,
        "suggested": {"target": ranked[0]["name"] if ranked and TARGET_NAME.search(ranked[0]["name"]) else None, "time": next(iter(times), None)},
    }


def _cell(v: object) -> str | None:
    if isinstance(v, pd.Timestamp):
        return str(v.date()) if v == v.normalize() else str(v)
    return None if v is None else str(int(v)) if isinstance(v, float) and v.is_integer() else str(v)[:60]


def _calendar(t: pd.Series) -> dict:
    """Row counts on a time axis, and a sensible place to cut: two thirds of the rows before it."""
    t = t.dropna().sort_values()
    unit = pick_unit(t, 130)
    p = t.dt.to_period(unit)
    n = p.value_counts().sort_index().reindex(pd.period_range(p.iloc[0], p.iloc[-1], freq=unit), fill_value=0)
    cut = pd.Timestamp(t.iloc[int(len(t) * 0.67)]).to_period(unit).start_time
    if cut <= t.iloc[0]:
        cut = n.index[len(n) // 2].start_time
    return {
        "unit": unit,
        "starts": [str(i.start_time.date()) for i in n.index],
        "rows": [int(v) for v in n],
        "first": str(t.iloc[0].date()),
        "last": str(t.iloc[-1].date()),
        "cut": str(cut.date()),
    }


def pick_unit(t: pd.Series, most: int = 40) -> str:
    """Day, week, month, quarter or year: the finest one that gives at most `most` periods."""
    days = max((t.max() - t.min()).days, 1)
    for unit, length in (("D", 1), ("W", 7), ("M", 30.4), ("Q", 91.3)):
        if days / length <= most:
            return unit
    return "Y"


@dataclass
class Table:
    """Features X, target y and time t, sorted by time."""

    X: pd.DataFrame
    y: pd.Series
    t: pd.Series
    task: str
    classes: list[str]
    skipped: list[dict]
    notes: list[str]
    days: list[str]


def build(df: pd.DataFrame, target: str, time: str) -> Table:
    for role, c in (("target", target), ("date", time)):
        if c not in df.columns:
            raise DataError(f"The {role} column '{c}' is not in this file.")
    if target == time:
        raise DataError("The target and the date must be two different columns.")
    t, notes = to_time(df[time]), []
    if t.notna().mean() < 0.5:
        raise DataError(f"'{time}' does not contain dates.")
    y, task, classes, note = _target(df[target])
    notes += [note] if note else []
    ok = t.notna() & y.notna()
    if (~ok).any():
        notes.append(f"{int((~ok).sum()):,} rows without a date or a target were left out.")
    order = t[ok].sort_values(kind="stable").index
    X, skipped, days = features(df.loc[order], [target, time], t[order])
    return Table(X.reset_index(drop=True), y[order].reset_index(drop=True), t[order].reset_index(drop=True), task, classes, skipped, notes, days)


def features(df: pd.DataFrame, leave: list[str], t: pd.Series) -> tuple[pd.DataFrame, list[dict], list[str]]:
    out, skipped, days = {}, [], []
    for c in df.columns:
        if c in leave:
            continue
        s, n = df[c], df[c].nunique()
        if n < 2 and not s.isna().any():
            skipped.append({"name": c, "why": "It has only one value."})
        elif looks_like_time(s) and not is_number(s):
            # A date always moves forward. Its distance to the row's own date does not have to.
            days.append(c)
            out[c] = (to_time(s) - t).dt.total_seconds() / 86400
        elif is_number(s):
            if ID_NAME.search(c) and n > 0.95 * s.notna().sum():
                skipped.append({"name": c, "why": "It looks like a row number or an ID."})
            else:
                out[c] = s.astype("float64")
        elif n > 50 and (n > 0.5 * s.notna().sum() or s.dropna().str.len().mean() > 60):
            skipped.append({"name": c, "why": "It looks like an ID or free text."})
        else:
            out[c] = s
    if not out:
        raise DataError("There is no usable feature column next to the target and the date.")
    return pd.DataFrame(out, index=df.index), skipped, days


def _target(s: pd.Series) -> tuple[pd.Series, str, list[str], str]:
    n = s.nunique()
    if n < 2:
        raise DataError(f"'{s.name}' has only one value, so there is nothing to predict.")
    if n == 2:
        values = sorted(s.dropna().unique(), key=str)
        named = [v for v in values if str(v).strip().lower().removesuffix(".0") in POSITIVE]
        pos = named[0] if len(named) == 1 else values[1]
        neg = values[0] if pos == values[1] else values[1]
        return (s == pos).astype("float64").where(s.notna()), "binary", [_label(neg), _label(pos)], ""
    if is_number(s) and n > 20:
        return s.astype("float64"), "regression", [], ""
    if n > 20:
        raise DataError(f"'{s.name}' has {n} different text values. A target needs at most 20 classes, or numbers.")
    count = s.value_counts()
    keep = sorted(count[count >= 20].index, key=str)
    if len(keep) < 2:
        raise DataError("At least two classes need 20 rows or more.")
    note = f"{len(count) - len(keep)} classes with fewer than 20 rows were left out." if len(keep) < len(count) else ""
    return s.map({v: float(i) for i, v in enumerate(keep)}).astype("float64"), "multiclass", [_label(v) for v in keep], note


def _label(v: object) -> str:
    return str(int(v)) if isinstance(v, (float, np.floating)) and float(v).is_integer() else str(v)
