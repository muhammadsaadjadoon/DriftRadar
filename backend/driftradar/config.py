"""Paths and limits."""

import os
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
BACKEND = ROOT / "backend"
STORAGE = Path(os.getenv("DRIFTRADAR_STORAGE", BACKEND / "storage"))
SAMPLES = BACKEND / "samples"
CASE_STUDY_FILE = BACKEND / "driftradar" / "case_study" / "results.json"
FRONTEND_DIST = ROOT / "frontend" / "dist"

MAX_UPLOAD_MB = int(os.getenv("DRIFTRADAR_MAX_UPLOAD_MB", "100"))
MAX_COLUMNS = 150
HISTORY_ROWS = 40_000  # rows used to train
FUTURE_ROWS = 30_000  # rows used to test
SESSION_DAYS = 14
GUEST_DAYS = 3
SECURE_COOKIE = os.getenv("DRIFTRADAR_SECURE_COOKIE", "0") == "1"  # set to 1 behind HTTPS
SEED = 42
