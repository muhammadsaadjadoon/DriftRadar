"""The model that is watched, and honest ways to score it."""

from __future__ import annotations

from collections.abc import Callable

import numpy as np
import pandas as pd
from sklearn.ensemble import HistGradientBoostingClassifier, HistGradientBoostingRegressor
from sklearn.model_selection import KFold, StratifiedKFold

from ..config import SEED
from .data import is_number

MAX_LEVELS = 120


class Encoder:
    """Numbers stay numbers. Text becomes a category code learned from the training rows; a value never seen before gets its own code."""

    def fit(self, X: pd.DataFrame) -> Encoder:
        self.levels = {c: {v: i for i, v in enumerate(sorted(X[c].value_counts().index[:MAX_LEVELS]))} for c in X if not is_number(X[c])}
        self.columns = list(X)
        return self

    def transform(self, X: pd.DataFrame) -> np.ndarray:
        out = np.empty((len(X), len(self.columns)))
        for j, c in enumerate(self.columns):
            if c in self.levels:
                m = self.levels[c]
                out[:, j] = [np.nan if v is None or v != v else m.get(v, len(m)) for v in X[c]]
            else:
                out[:, j] = X[c].to_numpy(dtype=float)
        return out


class Model:
    def __init__(self, task: str, rounds: int = 120):
        self.task, self.rounds = task, rounds

    def fit(self, X: pd.DataFrame, y: np.ndarray, weight: np.ndarray | None = None) -> Model:
        self.enc = Encoder().fit(X)
        kind = HistGradientBoostingRegressor if self.task == "regression" else HistGradientBoostingClassifier
        self.m = kind(
            max_iter=self.rounds,
            learning_rate=0.08,
            min_samples_leaf=max(5, min(20, len(X) // 40)),
            random_state=SEED,
            early_stopping=False,
            categorical_features=[c in self.enc.levels for c in X],
        ).fit(self.enc.transform(X), y, sample_weight=weight)
        return self

    def predict(self, X: pd.DataFrame | np.ndarray) -> np.ndarray:
        """A number for regression, a chance for two classes, one chance per class otherwise."""
        A = self.enc.transform(X) if isinstance(X, pd.DataFrame) else X
        if self.task == "regression":
            return self.m.predict(A)
        p = self.m.predict_proba(A)
        return p[:, 1] if self.task == "binary" else p


def auc(y: np.ndarray, p: np.ndarray, weight: np.ndarray | None = None) -> float:
    """Area under the ROC curve. `weight` holds how often each row was drawn, which makes bootstrapping fast."""
    w = np.ones(len(y)) if weight is None else weight
    order = np.argsort(p, kind="stable")
    y, w, p = y[order], w[order], p[order]
    group = np.r_[True, p[1:] != p[:-1]].cumsum() - 1
    neg, pos = np.bincount(group, w * (y == 0)), np.bincount(group, w * (y == 1))
    below = neg.cumsum() - neg / 2
    total = pos.sum() * neg.sum()
    return float((pos * below).sum() / total) if total > 0 else float("nan")


def score(task: str, y: np.ndarray, p: np.ndarray, weight: np.ndarray | None = None) -> float:
    """AUC for classes, R² for numbers. Higher is better for both."""
    if task == "regression":
        w = np.ones(len(y)) if weight is None else weight
        mean = np.average(y, weights=w)
        return float(1 - (w * (y - p) ** 2).sum() / max((w * (y - mean) ** 2).sum(), 1e-12))
    if task == "binary":
        return auc(y, p, weight)
    each = [auc((y == k).astype(float), p[:, k], weight) for k in range(p.shape[1])]
    return float(np.nanmean(each)) if not np.all(np.isnan(each)) else float("nan")


def draws(n: int, times: int, seed: int = SEED) -> np.ndarray:
    """Bootstrap weights: how often each row is drawn in each round."""
    r = np.random.default_rng(seed)
    return np.stack([np.bincount(r.integers(0, n, n), minlength=n) for _ in range(times)]).astype(float)


def interval(values: list[float] | np.ndarray) -> tuple[float, float]:
    v = np.asarray(values, float)
    v = v[~np.isnan(v)]
    return (float(np.quantile(v, 0.025)), float(np.quantile(v, 0.975))) if len(v) > 10 else (float("nan"), float("nan"))


def folds(task: str, y: np.ndarray, k: int = 5) -> list[tuple[np.ndarray, np.ndarray]]:
    if task == "regression":
        return list(KFold(k, shuffle=True, random_state=SEED).split(y))
    k = max(2, min(k, int(np.bincount(y.astype(int)).min())))
    return list(StratifiedKFold(k, shuffle=True, random_state=SEED).split(y, y))


def out_of_fold(
    task: str, X: pd.DataFrame, y: np.ndarray, tick: Callable[[float], None] = lambda f: None, importance: bool = False
) -> tuple[np.ndarray, dict[str, float]]:
    """Predictions for rows the model did not see. With `importance`, also what the score loses when a column is shuffled."""
    parts, out, cost = folds(task, y), None, dict.fromkeys(X, 0.0)
    r = np.random.default_rng(SEED)
    for i, (tr, te) in enumerate(parts):
        m = Model(task).fit(X.iloc[tr], y[tr])
        A = m.enc.transform(X.iloc[te])
        p = m.predict(A)
        if out is None:
            out = np.zeros((len(y), *p.shape[1:]))
        out[te] = p
        if importance:
            some = np.arange(len(te)) if len(te) <= 4000 else r.choice(len(te), 4000, replace=False)
            B, yb = A[some], y[te][some]
            base = score(task, yb, p[some])
            for j, c in enumerate(X):
                keep = B[:, j].copy()
                B[:, j] = r.permutation(keep)
                cost[c] += (base - score(task, yb, m.predict(B))) / len(parts)
                B[:, j] = keep
        tick((i + 1) / len(parts))
    return out, cost
