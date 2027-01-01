"""Run scans in the background and keep files tidy."""

from __future__ import annotations

import datetime as dt
import logging
import secrets
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import pandas as pd
from sqlalchemy import delete, select, update

from .config import GUEST_DAYS, STORAGE
from .db import Dataset, Login, Scan, SessionLocal, User, now
from .engine.data import DataError
from .engine.scan import run_scan

log = logging.getLogger("driftradar")
FILES = STORAGE / "files"
FILES.mkdir(parents=True, exist_ok=True)
_pool: ThreadPoolExecutor | None = None


def open_pool() -> None:
    global _pool
    _pool = ThreadPoolExecutor(max_workers=2, thread_name_prefix="scan")


def close_pool() -> None:
    if _pool:
        _pool.shutdown(wait=False, cancel_futures=True)


def new_id() -> str:
    return secrets.token_hex(8)


def file_of(dataset_id: str) -> Path:
    return FILES / f"{dataset_id}.parquet"


def load(dataset_id: str) -> pd.DataFrame:
    f = file_of(dataset_id)
    if not f.exists():
        raise DataError("The file behind this scan is gone. Upload it again.")
    df = pd.read_parquet(f)
    for c in df.columns:
        if not pd.api.types.is_numeric_dtype(df[c]) and not pd.api.types.is_datetime64_any_dtype(df[c]):
            df[c] = df[c].astype(object).where(df[c].notna(), None)
    return df


def start(scan_id: str) -> None:
    assert _pool, "the server has not started"
    _pool.submit(_run, scan_id)


def _run(scan_id: str) -> None:
    def save(**values) -> None:
        with SessionLocal() as db:
            db.execute(update(Scan).where(Scan.id == scan_id).values(**values))
            db.commit()

    with SessionLocal() as db:
        s = db.get(Scan, scan_id)
        if not s:
            return
        dataset_id, setup = s.dataset_id, s.setup
    try:
        r = run_scan(
            load(dataset_id),
            setup["target"],
            setup["time"],
            setup["train_end"],
            setup.get("test_start"),
            setup.get("test_end"),
            lambda p, text: save(progress=p, step=text),
        )
        v = {x["id"]: x["score"] for x in r["versions"]}
        summary = {
            "state": r["health"]["state"],
            "drifted": r["health"]["drifted"],
            "moving": r["health"]["moving"],
            "features": len(r["features"]),
            "rows": r["rows"],
            "metric": r["metric"],
            "target": r["target"],
            "past": r["score"]["past"]["score"],
            "future": r["score"]["future"]["score"],
            "plan": v.get("plan"),
            "advice": r["advice"]["title"],
            "line": [[-p["score"] if r["typical"] and p["score"] is not None else p["score"], p["zone"]] for p in r["periods"]],
            "from": r["history"]["from"],
            "to": r["future"]["to"],
        }
        save(status="done", progress=100, step="Finished", result=r, summary=summary)
    except DataError as e:
        save(status="failed", step=str(e)[:200])
    except Exception:
        log.exception("Scan %s failed", scan_id)
        save(status="failed", step="Something in this file could not be processed. Check the target and the date, then run it again.")


def drop_dataset(dataset_id: str) -> None:
    file_of(dataset_id).unlink(missing_ok=True)


def tidy_up() -> None:
    """On start: close interrupted scans, remove old guests, expired logins and unused files."""
    with SessionLocal() as db:
        db.execute(update(Scan).where(Scan.status == "running").values(status="failed", step="The server stopped during this scan. Run it again."))
        db.execute(delete(Login).where(Login.expires < now()))
        db.execute(delete(User).where(User.is_guest, User.created < now() - dt.timedelta(days=GUEST_DAYS)))
        used = select(Scan.dataset_id)
        db.execute(delete(Dataset).where(Dataset.id.not_in(used), Dataset.created < now() - dt.timedelta(days=1)))
        db.commit()
        known = set(db.scalars(select(Dataset.id)))
    for f in FILES.glob("*.parquet"):
        if f.stem not in known:
            f.unlink(missing_ok=True)
