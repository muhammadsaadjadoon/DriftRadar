"""HTTP API and hosting for the web app."""

from __future__ import annotations

import base64
import binascii
import csv
import datetime as dt
import io
import json
import re
from contextlib import asynccontextmanager
from functools import lru_cache
from pathlib import Path
from typing import Annotated, Literal

from fastapi import Depends, FastAPI, File, HTTPException, Request, Response, UploadFile
from fastapi.responses import FileResponse, JSONResponse, PlainTextResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, EmailStr, Field, field_validator
from sqlalchemy import func, select

from . import __version__, jobs
from .config import CASE_STUDY_FILE, FRONTEND_DIST, MAX_UPLOAD_MB, ROOT, SAMPLES
from .db import Check, Dataset, Login, Scan, User
from .engine.codegen import write_script
from .engine.data import DataError, describe, read_table
from .engine.scan import check_batch
from .security import Db, Me, check_password, cleared, failed, hash_password, optional_user, same_site, sign_in, sign_out, slow_down

SAMPLE_INFO = {
    "complaints": {
        "title": "Bank complaints",
        "about": "Will the customer get money back?",
        "source": "150,000 real complaints, 2018 to 2026",
        "file": ROOT / "data" / "complaints.parquet",
        "setup": {"target": "got_money_back", "time": "date_received", "train_end": "2023-08-01", "test_start": "2026-01-01"},
    },
    "bikes": {
        "title": "Bike rentals",
        "about": "How many bikes will be rented today?",
        "source": "Real, Washington, D.C., 2011 and 2012",
        "file": SAMPLES / "bikes.csv",
        "setup": {"target": "rentals", "time": "date", "train_end": "2012-01-01", "test_start": None},
    },
    "loans": {
        "title": "Loan defaults",
        "about": "Will the loan be paid back?",
        "source": "Made up, so every change is known",
        "file": SAMPLES / "loans.csv",
        "setup": {"target": "defaulted", "time": "applied_on", "train_end": "2025-07-01", "test_start": None},
    },
}


@asynccontextmanager
async def lifespan(_: FastAPI):
    jobs.tidy_up()
    jobs.open_pool()
    yield
    jobs.close_pool()


app = FastAPI(title="DriftRadar API", version=__version__, lifespan=lifespan, dependencies=[Depends(same_site)])


@app.exception_handler(DataError)
def data_error(_: Request, e: DataError) -> JSONResponse:
    return JSONResponse({"detail": str(e)}, 422)


# Accounts ------------------------------------------------------------------

Name = Annotated[str, Field(min_length=1, max_length=80)]
Password = Annotated[str, Field(min_length=8, max_length=200)]


class Clean(BaseModel):
    @field_validator("name", "role", mode="before", check_fields=False)
    @classmethod
    def trim(cls, v: object) -> object:
        return v.strip() if isinstance(v, str) else v


class Register(Clean):
    name: Name
    email: EmailStr
    password: Password


class SignIn(BaseModel):
    email: Annotated[str, Field(max_length=254)]
    password: Annotated[str, Field(max_length=200)]


class ProfileChange(Clean):
    name: Name | None = None
    role: Annotated[str, Field(max_length=80)] | None = None
    avatar: Annotated[str, Field(max_length=700_000)] | None = None


class PasswordChange(BaseModel):
    current: Annotated[str, Field(max_length=200)]
    new: Password


class Confirm(BaseModel):
    password: Annotated[str, Field(max_length=200)] = ""


def me_view(u: User) -> dict:
    return {
        "id": u.id,
        "name": u.name,
        "email": u.email,
        "role": u.role,
        "avatar": u.avatar,
        "guest": u.is_guest,
        "since": u.created.isoformat() + "Z",
    }


@app.get("/api/me")
def me(user: Annotated[User | None, Depends(optional_user)]) -> dict:
    return {"user": me_view(user) if user else None}


@app.post("/api/auth/register", status_code=201)
def register(body: Register, response: Response, db: Db, user: Annotated[User | None, Depends(optional_user)]) -> dict:
    """Create an account. A guest keeps their work: the guest becomes the account."""
    email = body.email.lower()
    if db.scalar(select(User.id).where(User.email == email)):
        raise HTTPException(409, "An account with this email already exists. Sign in instead.")
    if user and user.is_guest:
        user.name, user.email, user.password, user.is_guest = body.name, email, hash_password(body.password), False
        db.commit()
        return {"user": me_view(user)}
    user = User(name=body.name, email=email, password=hash_password(body.password))
    db.add(user)
    db.commit()
    sign_in(db, user, response)
    return {"user": me_view(user)}


@app.post("/api/auth/login")
def login(body: SignIn, response: Response, db: Db) -> dict:
    email = body.email.strip().lower()
    slow_down(email)
    user = db.scalar(select(User).where(User.email == email))
    if not check_password(body.password, user.password if user else None):
        failed(email)
        raise HTTPException(401, "Email or password is not correct.")
    cleared(email)
    sign_in(db, user, response)
    return {"user": me_view(user)}


@app.post("/api/auth/guest", status_code=201)
def guest(response: Response, db: Db) -> dict:
    user = User(name="Guest", is_guest=True)
    db.add(user)
    db.commit()
    sign_in(db, user, response)
    return {"user": me_view(user)}


@app.post("/api/auth/logout", status_code=204)
def logout(request: Request, response: Response, db: Db) -> None:
    sign_out(db, request, response)


@app.patch("/api/me")
def change_profile(body: ProfileChange, user: Me, db: Db) -> dict:
    if body.name is not None:
        user.name = body.name
    if body.role is not None:
        user.role = body.role
    if body.avatar is not None:
        user.avatar = _picture(body.avatar) if body.avatar else None
    db.commit()
    return {"user": me_view(user)}


def _picture(url: str) -> str:
    m = re.fullmatch(r"data:image/(png|jpeg|webp);base64,([A-Za-z0-9+/=]+)", url)
    try:
        raw = base64.b64decode(m[2], validate=True) if m else b""
    except binascii.Error:
        raw = b""
    start = {b"\x89PNG": "png", b"\xff\xd8\xff": "jpeg", b"RIFF": "webp"}
    if not m or not any(raw.startswith(k) and v == m[1] for k, v in start.items()):
        raise HTTPException(422, "Choose a PNG, JPG or WebP picture.")
    return url


@app.post("/api/me/password", status_code=204)
def change_password(body: PasswordChange, user: Me, db: Db, request: Request, response: Response) -> None:
    """Change the password and sign out every other device."""
    key = f"password:{user.id}"
    slow_down(key)
    if not check_password(body.current, user.password):
        failed(key)
        raise HTTPException(422, "The current password is not correct.")
    user.password = hash_password(body.new)
    db.query(Login).filter(Login.user_id == user.id).delete()
    db.commit()
    sign_in(db, user, response)


@app.post("/api/me/delete", status_code=204)
def delete_account(body: Confirm, user: Me, db: Db, response: Response) -> None:
    key = f"password:{user.id}"
    slow_down(key)
    if not user.is_guest and not check_password(body.password, user.password):
        failed(key)
        raise HTTPException(422, "The password is not correct.")
    for d in db.scalars(select(Dataset.id).where(Dataset.user_id == user.id)):
        jobs.drop_dataset(d)
    db.delete(user)
    db.commit()
    response.delete_cookie("driftradar_session", path="/")


# Tables ---------------------------------------------------------------------


def _store(db: Db, user: User, name: str, raw: bytes) -> dict:
    df = read_table(name, raw)
    d = Dataset(id=jobs.new_id(), user_id=user.id, name=name, rows=len(df), info=describe(df))
    df.to_parquet(jobs.file_of(d.id), index=False)
    db.add(d)
    db.commit()
    return {"id": d.id, "name": d.name, **d.info}


def _read(file: UploadFile) -> tuple[str, bytes]:
    raw = file.file.read(MAX_UPLOAD_MB * 1024 * 1024 + 1)
    if len(raw) > MAX_UPLOAD_MB * 1024 * 1024:
        raise HTTPException(413, f"The file is larger than {MAX_UPLOAD_MB} MB. Upload a sample of the rows.")
    return Path(file.filename or "table.csv").name[:200], raw


@app.get("/api/samples")
def samples() -> list[dict]:
    return [{"id": k, "title": v["title"], "about": v["about"], "source": v["source"]} for k, v in SAMPLE_INFO.items()]


@app.post("/api/datasets/sample/{name}", status_code=201)
def use_sample(name: Literal["complaints", "bikes", "loans"], user: Me, db: Db) -> dict:
    s = SAMPLE_INFO[name]
    d = _store(db, user, s["file"].name, s["file"].read_bytes())
    return {**d, "title": s["title"], "suggested": {**d["suggested"], **s["setup"]}}


@app.post("/api/datasets", status_code=201)
def upload(file: Annotated[UploadFile, File()], user: Me, db: Db) -> dict:
    return _store(db, user, *_read(file))


# Scans ----------------------------------------------------------------------


class Setup(BaseModel):
    target: str
    time: str
    train_end: dt.date
    test_start: dt.date | None = None
    test_end: dt.date | None = None

    def plain(self) -> dict:
        return {k: str(v) if isinstance(v, dt.date) else v for k, v in self.model_dump().items()}


class NewScan(Setup, Clean):
    dataset_id: str
    name: Annotated[str, Field(min_length=1, max_length=120)]


class Rename(Clean):
    name: Annotated[str, Field(min_length=1, max_length=120)]


def _own(db: Db, user: User, scan_id: str) -> Scan:
    s = db.get(Scan, scan_id)
    if not s or s.user_id != user.id:
        raise HTTPException(404, "This monitor does not exist.")
    return s


def _done(s: Scan) -> dict:
    if s.status != "done":
        raise HTTPException(409, "This scan is not finished.")
    return s.result


def _card(s: Scan, file_name: str) -> dict:
    return {
        "id": s.id,
        "name": s.name,
        "file": file_name,
        "status": s.status,
        "progress": s.progress,
        "step": s.step,
        "summary": s.summary,
        "created": s.created.isoformat() + "Z",
    }


@app.post("/api/scans", status_code=201)
def new_scan(body: NewScan, user: Me, db: Db) -> dict:
    d = db.get(Dataset, body.dataset_id)
    if not d or d.user_id != user.id:
        raise HTTPException(404, "Upload the file again. It is no longer here.")
    s = Scan(
        id=jobs.new_id(), user_id=user.id, dataset_id=d.id, name=body.name, setup=Setup(**body.model_dump(include=set(Setup.model_fields))).plain()
    )
    db.add(s)
    db.commit()
    jobs.start(s.id)
    return _card(s, d.name)


@app.get("/api/scans")
def list_scans(user: Me, db: Db) -> list[dict]:
    q = select(Scan, Dataset.name).join(Dataset, Dataset.id == Scan.dataset_id).where(Scan.user_id == user.id).order_by(Scan.created.desc())
    return [_card(s, n) for s, n in db.execute(q)]


@app.get("/api/scans/{scan_id}")
def one_scan(scan_id: str, user: Me, db: Db) -> dict:
    s = _own(db, user, scan_id)
    checks = db.scalars(select(Check).where(Check.scan_id == s.id).order_by(Check.created.desc()))
    return {
        **_card(s, db.get(Dataset, s.dataset_id).name),
        "setup": s.setup,
        "result": s.result if s.status == "done" else None,
        "checks": [_check_view(c) for c in checks],
    }


def _check_view(c: Check) -> dict:
    return {"id": c.id, "name": c.name, "created": c.created.isoformat() + "Z", **c.result}


@app.patch("/api/scans/{scan_id}")
def rename(scan_id: str, body: Rename, user: Me, db: Db) -> dict:
    s = _own(db, user, scan_id)
    s.name = body.name
    db.commit()
    return {"name": s.name}


@app.post("/api/scans/{scan_id}/rerun")
def rerun(scan_id: str, user: Me, db: Db, body: Setup | None = None) -> dict:
    """Scan again, with the same dates or with new ones."""
    s = _own(db, user, scan_id)
    if s.status == "running":
        raise HTTPException(409, "This scan is already running.")
    if body:
        s.setup = body.plain()
        db.query(Check).filter(Check.scan_id == s.id).delete()  # they were compared with another history
    s.status, s.progress, s.step, s.result, s.summary = "running", 0, "Waiting to start", None, None
    db.commit()
    jobs.start(s.id)
    return _card(s, db.get(Dataset, s.dataset_id).name)


@app.delete("/api/scans/{scan_id}", status_code=204)
def delete_scan(scan_id: str, user: Me, db: Db) -> None:
    s = _own(db, user, scan_id)
    dataset_id = s.dataset_id
    db.delete(s)
    db.flush()
    if not db.scalar(select(func.count()).select_from(Scan).where(Scan.dataset_id == dataset_id)):
        db.delete(db.get(Dataset, dataset_id))
        jobs.drop_dataset(dataset_id)
    db.commit()


@app.post("/api/scans/{scan_id}/checks", status_code=201)
def new_check(scan_id: str, file: Annotated[UploadFile, File()], user: Me, db: Db) -> dict:
    """Compare a newer file with the history of this scan."""
    s = _own(db, user, scan_id)
    r = _done(s)
    name, raw = _read(file)
    c = Check(id=jobs.new_id(), scan_id=s.id, name=name, result=check_batch(jobs.load(s.dataset_id), s.setup, r, read_table(name, raw, least=30)))
    db.add(c)
    db.commit()
    return _check_view(c)


@app.delete("/api/scans/{scan_id}/checks/{check_id}", status_code=204)
def delete_check(scan_id: str, check_id: str, user: Me, db: Db) -> None:
    s = _own(db, user, scan_id)
    c = db.get(Check, check_id)
    if not c or c.scan_id != s.id:
        raise HTTPException(404, "This check does not exist.")
    db.delete(c)
    db.commit()


def _file(text: str, name: str, kind: str) -> PlainTextResponse:
    safe = re.sub(r"[^A-Za-z0-9_.-]+", "_", name).strip("_") or "file"
    return PlainTextResponse(text, media_type=kind, headers={"Content-Disposition": f'attachment; filename="{safe}"'})


@app.get("/api/scans/{scan_id}/features.csv")
def features_csv(scan_id: str, user: Me, db: Db) -> PlainTextResponse:
    """The drift table for a spreadsheet."""
    s = _own(db, user, scan_id)
    out = io.StringIO()
    w = csv.writer(out, lineterminator="\n")
    w.writerow(["feature", "psi", "psi_inside_training", "level", "test", "effect", "p_value", "importance", "action", "reason"])
    for x in _done(s)["features"]:
        w.writerow([x["name"], x["psi"], x["usual"], x["level"], x["test"], x["size"], f"{x['p']:.3g}", x["importance"], x["action"], x["reason"]])
    return _file(out.getvalue(), f"{s.name}_features.csv", "text/csv; charset=utf-8")


@app.get("/api/scans/{scan_id}/retrain.py")
def script(scan_id: str, user: Me, db: Db) -> PlainTextResponse:
    s = _own(db, user, scan_id)
    return _file(write_script(_done(s), s.setup, db.get(Dataset, s.dataset_id).name), "retrain.py", "text/x-python; charset=utf-8")


# Case study and app -----------------------------------------------------------


@lru_cache(maxsize=1)
def _case_study() -> dict:
    return json.loads(CASE_STUDY_FILE.read_text(encoding="utf-8"))


@app.get("/api/case-study")
def case_study() -> dict:
    return _case_study()


@app.get("/api/health")
def health() -> dict:
    return {"status": "ok", "version": __version__}


@app.api_route("/api/{path:path}", methods=["GET", "POST", "PUT", "PATCH", "DELETE"], include_in_schema=False)
def no_such_api(path: str) -> None:
    raise HTTPException(404, "Not found")


if FRONTEND_DIST.exists():
    app.mount("/assets", StaticFiles(directory=FRONTEND_DIST / "assets"), name="assets")

    @app.get("/{path:path}", include_in_schema=False)
    def web_app(path: str) -> FileResponse:
        """Unknown paths open the app, so page links work."""
        f = (FRONTEND_DIST / path).resolve()
        inside = f.is_file() and FRONTEND_DIST.resolve() in f.parents
        return FileResponse(f if inside else FRONTEND_DIST / "index.html")
