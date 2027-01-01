"""How far has each feature moved?"""

from __future__ import annotations

import numpy as np
import pandas as pd
from scipy import stats

from .data import is_number

MOVING, DRIFTED = 0.10, 0.25  # the usual limits for the population stability index
TOP = 20


class Ruler:
    """Bins learned from the history. Ten equal groups for numbers, the 20 most common values for text. Empty and new values have their own bin."""

    def __init__(self, s: pd.Series):
        self.number = is_number(s)
        if self.number:
            v = s.dropna().to_numpy(float)
            self.edges = np.unique(np.quantile(v, np.linspace(0.1, 0.9, 9))) if len(v) else np.array([])
            # A bin edge on the largest value would leave the last bin empty.
            self.edges = self.edges[self.edges < v.max()] if len(v) else self.edges
            self.size = len(self.edges) + 2
        else:
            count = s.value_counts()
            # A value needs enough rows to have a bin of its own, or its share would be mostly luck.
            solid = count.index[count >= max(8, 0.005 * count.sum())]
            self.top = {v: i for i, v in enumerate((solid if len(solid) else count.index)[:TOP])}
            self.known = set(count.index)
            self.size = len(self.top) + 3  # the rest, never seen before, empty
        self.base = self.count(s)
        if not self.number:
            # Some new values turn up by chance, even when nothing changed. Good and Turing: their share is about
            # the share of values seen exactly once. Without this, a column such as "company" would always look drifted.
            once = float(min((count == 1).sum(), self.base[len(self.top)]))
            self.base[len(self.top)] -= once
            self.base[len(self.top) + 1] += once

    def place(self, s: pd.Series) -> np.ndarray:
        if self.number:
            v = s.to_numpy(float)
            return np.where(np.isnan(v), self.size - 1, np.searchsorted(self.edges, np.nan_to_num(v), side="left"))
        k = len(self.top)
        return np.array([k + 2 if v is None or v != v else self.top.get(v, k if v in self.known else k + 1) for v in s], dtype=int)

    def count(self, s: pd.Series) -> np.ndarray:
        return np.bincount(self.place(s), minlength=self.size).astype(float)


def psi(a: np.ndarray, b: np.ndarray) -> float:
    """Population stability index of two bin counts, minus what pure chance would give for samples of this size."""
    used = (a + b) > 0
    a, b = a[used], b[used]
    if len(a) < 2 or a.sum() == 0 or b.sum() == 0:
        return 0.0
    n, m, k = a.sum(), b.sum(), len(a)
    p, q = (a + 0.5) / (n + 0.5 * k), (b + 0.5) / (m + 0.5 * k)
    return float(max(0.0, ((q - p) * np.log(q / p)).sum() - (k - 1) * (1 / n + 1 / m)))


def test(a: pd.Series, b: pd.Series, ruler: Ruler) -> tuple[str, float, float]:
    """Kolmogorov-Smirnov for numbers and chi-square for text: name, size from 0 to 1, p-value."""
    if ruler.number:
        x, y = a.dropna(), b.dropna()
        if len(x) < 5 or len(y) < 5:
            return "Kolmogorov-Smirnov", 0.0, 1.0
        r = stats.ks_2samp(x, y, method="asymp")
        return "Kolmogorov-Smirnov", float(r.statistic), float(r.pvalue)
    t = np.stack([ruler.base, ruler.count(b)])
    t = t[:, t.sum(0) > 0]
    if t.shape[1] < 2:
        return "Chi-square", 0.0, 1.0
    r = stats.chi2_contingency(t, correction=False)
    return "Chi-square", float(np.sqrt(r.statistic / t.sum())), float(r.pvalue)


def holm(p: list[float]) -> list[float]:
    order, out, high = np.argsort(p), [1.0] * len(p), 0.0
    for i, j in enumerate(order):
        high = max(high, min(1.0, p[j] * (len(p) - i)))
        out[j] = high
    return out


def level(v: float) -> str:
    return "drifted" if v >= DRIFTED else "moving" if v >= MOVING else "stable"


# Shapes for the drift terrain ------------------------------------------------------


def _axis(s: pd.Series) -> tuple[bool, float, float]:
    """Use a log axis when the values are positive and reach far. Cut the outer half percent."""
    v = s.dropna().to_numpy(float)
    low, high = np.quantile(v, [0.005, 0.995])
    log = bool(v.min() >= 0 and high > 50 * max(np.median(v), 1e-9) and high > 20) or bool(
        v.min() >= 0 and len(v) > 50 and stats.skew(v) > 4 and high > 20
    )
    if log:
        low, high = np.log1p(max(low, 0)), np.log1p(high)
    return (log, low, high) if high > low else (log, low - 0.5, low + 0.5)


def terrain(s: pd.Series, period: np.ndarray, periods: int, bins: int = 44) -> dict:
    """The shape of a feature in every period, as rows of equal area. Text gets one column per common value."""
    if is_number(s) and s.nunique() > 8:
        log, low, high = _axis(s)
        v = np.log1p(np.clip(s.to_numpy(float), 0, None)) if log else s.to_numpy(float)
        edge = np.linspace(low, high, bins + 1)
        soft = np.exp(-0.5 * (np.arange(-4, 5) / 1.25) ** 2)
        soft /= soft.sum()
        rows = []
        for i in range(periods):
            h = np.histogram(np.clip(v[(period == i) & ~np.isnan(v)], low, high), bins=edge)[0].astype(float)
            h = np.convolve(np.pad(h, 4, mode="reflect"), soft, mode="valid") if h.sum() else h
            rows.append([round(float(x), 4) for x in h / max(h.sum(), 1)])
        at = np.linspace(low, high, 5)
        return {"kind": "number", "log": log, "ticks": [_show(float(np.expm1(x)) if log else float(x)) for x in at], "rows": rows}
    v = s if not is_number(s) else s.map(lambda x: None if x != x else _show(x))
    top = list(v.value_counts().index[:8])
    if is_number(s):
        top = sorted(top, key=lambda x: float(x.replace(",", "")))
    rest = v.notna() & ~v.isin(top)
    rows = []
    for i in range(periods):
        at = period == i
        n = max(int((at & v.notna().to_numpy()).sum()), 1)
        rows.append(
            [round(float((at & (v == k).to_numpy()).sum() / n), 4) for k in top]
            + ([round(float((at & rest.to_numpy()).sum() / n), 4)] if rest.any() else [])
        )
    return {"kind": "text", "log": False, "ticks": [str(k)[:60] for k in top] + (["All others"] if rest.any() else []), "rows": rows}


def _show(v: float) -> str:
    """A number as a person would write it, without 6.7e-05."""
    if abs(v) >= 1000:
        return f"{v:,.0f}"
    return f"{v:.3g}" if v == 0 or abs(v) >= 0.001 else f"{v:.6f}".rstrip("0")
