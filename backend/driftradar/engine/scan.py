"""One scan, from a table to the full report."""

from __future__ import annotations

from collections.abc import Callable

import numpy as np
import pandas as pd
from sklearn.ensemble import HistGradientBoostingClassifier

from ..config import FUTURE_ROWS, HISTORY_ROWS, SEED
from . import drift
from .data import DataError, Table, build, features, is_number, pick_unit, to_time
from .model import Encoder, Model, auc, draws, folds, interval, out_of_fold, score

Progress = Callable[[int, str], None]
ESSENTIAL = 0.05  # a feature that carries this share of the model’s skill is too valuable to drop
NAMES = {
    "all": "Original model",
    "plan": "Stable plan",
    "strict": "Every drifted feature dropped",
    "weighted": "Weighted to look like today",
    "recent": "Recent history only",
    "fresh": "Trained on the new data",
}


def split(t: pd.Series, train_end: str, test_start: str | None, test_end: str | None) -> tuple[np.ndarray, np.ndarray]:
    a = pd.Timestamp(train_end)
    b = pd.Timestamp(test_start) if test_start else a
    if b < a:
        raise DataError("The test period cannot start before the training period ends.")
    before, after = (t < a).to_numpy(), (t >= b).to_numpy()
    if test_end:
        after = after & (t < pd.Timestamp(test_end) + pd.Timedelta(days=1)).to_numpy()
    return before, after


def _sample(at: np.ndarray, most: int, r: np.random.Generator) -> np.ndarray:
    i = np.flatnonzero(at)
    return i if len(i) <= most else np.sort(r.choice(i, most, replace=False))


def _check(d: Table, h: np.ndarray, f: np.ndarray) -> None:
    if len(h) < 250:
        raise DataError(f"Only {len(h)} rows lie before the training end. At least 250 are needed. Move the date to the right.")
    if len(f) < 80:
        raise DataError(f"Only {len(f)} rows lie in the test period. At least 80 are needed. Move the date to the left.")
    if d.task != "regression":
        for name, i in (("training", h), ("test", f)):
            n = d.y.iloc[i].value_counts().reindex(range(len(d.classes))).fillna(0)
            if n.min() < 10:
                raise DataError(
                    f"The {name} period has only {int(n.min())} rows with the result '{d.classes[int(n.idxmin())]}'. At least 10 are needed. Move the date."
                )


def run_scan(
    df: pd.DataFrame,
    target: str,
    time: str,
    train_end: str,
    test_start: str | None = None,
    test_end: str | None = None,
    progress: Progress = lambda p, t: None,
) -> dict:
    progress(2, "Reading your table")
    d = build(df, target, time)
    r = np.random.default_rng(SEED)
    before, after = split(d.t, train_end, test_start, test_end)
    h, f = _sample(before, HISTORY_ROWS, r), _sample(after, FUTURE_ROWS, r)
    _check(d, h, f)
    H, F, yh, yf = d.X.iloc[h], d.X.iloc[f], d.y.iloc[h].to_numpy(), d.y.iloc[f].to_numpy()
    empty = [c for c in d.X if H[c].nunique() < 1]
    if empty:
        H, F = H.drop(columns=empty), F.drop(columns=empty)
        d.skipped += [{"name": c, "why": "It was always empty in the training period."} for c in empty]
    if not H.shape[1]:
        raise DataError("No feature has values in the training period.")

    progress(5, "Training on the past")
    past, cost = out_of_fold(d.task, H, yh, lambda x: progress(5 + int(27 * x), "Testing the model on its own past"), importance=True)
    model = Model(d.task).fit(H, yh)
    now = model.predict(F)
    progress(36, "Comparing the past with the future")
    Wh, Wf = draws(len(h), 200), draws(len(f), 200, SEED + 1)
    past_draws = np.array([score(d.task, yh, past, w) for w in Wh])
    now_draws = np.array([score(d.task, yf, now, w) for w in Wf])
    before_score, after_score = score(d.task, yh, past), score(d.task, yf, now)
    gap = interval(now_draws - past_draws)
    expected = {
        "past": _num(before_score, past_draws),
        "future": _num(after_score, now_draws),
        "change": round(after_score - before_score, 4),
        "low": round(gap[0], 4),
        "high": round(gap[1], 4),
    }

    unit, periods, where = _periods(d.t, before, after)
    rows = _per_period(d, model, periods, where, h, past, f, now, before, after)

    progress(44, "Measuring every feature")
    found = _features(d, H, F, yh, yf, cost, periods, where, r, progress)
    progress(66, "Asking a model to tell old from new")
    apart = _tell_apart(H, F, r, [x["name"] for x in found if x["overlap"] < 0.1])
    plan = choose(found)
    progress(72, "Retraining")
    versions, chances = _versions(
        d, H, F, yh, yf, d.t.iloc[h], d.t.iloc[f], found, plan, past_draws, now, now_draws, Wf, apart.pop("_weight"), progress
    )
    progress(94, "Checking each drifted feature on its own")
    _drop_one(d, H, F, yh, yf, found, after_score, now_draws, Wf)
    for p in rows:
        i = np.flatnonzero(where[f] == p["i"])
        p["plan"] = _safe(d.task, yf[i], chances["plan"][i], _period_score) if p["zone"] == "future" and "plan" in chances else None
    progress(98, "Writing the report")
    return {
        "target": target,
        "time": time,
        "task": d.task,
        "classes": d.classes,
        "metric": "r2" if d.task == "regression" else "auc",
        "notes": d.notes,
        "skipped": d.skipped,
        "rows": len(d.y),
        "history": {
            "rows": int(before.sum()),
            "used": len(h),
            "from": _day(d.t[before].min()),
            "to": _day(d.t[before].max()),
            "level": _level(d, yh),
        },
        "future": {"rows": int(after.sum()), "used": len(f), "from": _day(d.t[after].min()), "to": _day(d.t[after].max()), "level": _level(d, yf)},
        "score": expected,
        "typical": [_r(float(np.abs(yh - past).mean())), _r(float(np.abs(yf - now).mean()))] if d.task == "regression" else None,
        "unit": unit,
        "periods": rows,
        "features": found,
        "apart": apart,
        "plan": plan,
        "versions": versions,
        "health": health(expected, versions, found),
        "advice": advice(expected, versions, found, _level(d, yf), _r(float(now.mean()))),
    }


def _num(v: float, sample: np.ndarray) -> dict:
    low, high = interval(sample)
    return {"score": round(v, 4), "low": round(low, 4), "high": round(high, 4)}


def _day(t: pd.Timestamp) -> str:
    return str(t.date())


def _level(d: Table, y: np.ndarray) -> float | None:
    return None if d.task == "multiclass" else round(float(y.mean()), 5)


def _period_score(task: str, y: np.ndarray, p: np.ndarray, w: np.ndarray | None = None) -> float:
    """Inside one short period R² jumps around, because the results hardly differ there. So numbers are judged by their typical error."""
    return float(np.average(np.abs(y - p), weights=w)) if task == "regression" else score(task, y, p, w)


def _safe(task: str, y: np.ndarray, p: np.ndarray, rule: Callable = score) -> float | None:
    if len(y) < 25 or (task == "binary" and min(y.sum(), len(y) - y.sum()) < 5) or (task == "regression" and np.std(y) == 0):
        return None
    v = rule(task, y, p)
    return None if np.isnan(v) else round(v, 4)


# Time --------------------------------------------------------------------------------


def _periods(t: pd.Series, before: np.ndarray, after: np.ndarray) -> tuple[str, list[str], np.ndarray]:
    used = t[before | after]
    unit = pick_unit(used)
    p = t.dt.to_period(unit)
    span = pd.period_range(used.min().to_period(unit), used.max().to_period(unit), freq=unit)
    where = span.get_indexer(p)
    return unit, [str(i.start_time.date()) if unit in "DW" else str(i) for i in span], where


def _per_period(
    d: Table,
    model: Model,
    periods: list[str],
    where: np.ndarray,
    h: np.ndarray,
    past: np.ndarray,
    f: np.ndarray,
    now: np.ndarray,
    before: np.ndarray,
    after: np.ndarray,
) -> list[dict]:
    """Score in every period. Inside the history the predictions come from models that did not see the row."""
    out = []
    between = ~before & ~after
    for i, name in enumerate(periods):
        here = where == i
        n = {"history": int((here & before).sum()), "gap": int((here & between).sum()), "future": int((here & after).sum())}
        zone = max(n, key=n.get)
        row = {"i": i, "label": name, "zone": zone, "rows": sum(n.values()), "score": None, "low": None, "high": None, "real": None, "said": None}
        if zone == "gap":
            at = np.flatnonzero(here & between)[:4000]
            y, p = d.y.iloc[at].to_numpy(), model.predict(d.X.iloc[at][model.enc.columns]) if len(at) else np.array([])
        else:
            pos, pred = (h, past) if zone == "history" else (f, now)
            at = np.flatnonzero(where[pos] == i)
            y, p = d.y.iloc[pos[at]].to_numpy(), pred[at]
        v = _safe(d.task, y, p, _period_score) if len(y) else None
        if v is not None:
            low, high = interval([_period_score(d.task, y, p, w) for w in draws(len(y), 60, i)])
            row.update(score=v, low=None if np.isnan(low) else round(low, 4), high=None if np.isnan(high) else round(high, 4))
        if len(y) >= 10 and d.task != "multiclass":
            row.update(real=round(float(y.mean()), 5), said=round(float(p.mean()), 5))
        out.append(row)
    return out


# Features -------------------------------------------------------------------------------


def _features(
    d: Table,
    H: pd.DataFrame,
    F: pd.DataFrame,
    yh: np.ndarray,
    yf: np.ndarray,
    cost: dict[str, float],
    periods: list[str],
    where: np.ndarray,
    r: np.random.Generator,
    progress: Progress,
) -> list[dict]:
    total = sum(max(v, 0) for v in cost.values()) or 1.0
    half = len(H) // 2  # rows are in time order, so this is the older and the newer half of the history
    look = _sample(where >= 0, 60_000, r)
    X, wh = d.X.iloc[look], where[look]
    out = []
    for k, c in enumerate(H):
        progress(44 + int(21 * k / H.shape[1]), f"Measuring {c}")
        rule = drift.Ruler(H[c])
        a, b = rule.count(H[c]), rule.count(F[c])
        name, size, p = drift.test(H[c], F[c], rule)
        early, late = rule.count(H[c].iloc[:half]), rule.count(H[c].iloc[half:])
        place = rule.place(X[c])
        by = []
        for i in range(len(periods)):
            n = np.bincount(place[wh == i], minlength=rule.size).astype(float)
            by.append(round(min(drift.psi(rule.base, n), 9.99), 3) if n.sum() >= 20 else None)
        v = drift.psi(rule.base, b)
        share = max(cost[c], 0) / total
        row = {
            "name": c,
            "kind": "number" if rule.number else "text",
            "psi": round(min(v, 9.99), 3),
            "usual": round(drift.psi(early, late), 3),
            "level": drift.level(v),
            "test": name,
            "size": round(size, 3),
            "p": p,
            "importance": round(share, 4),
            "cost": round(cost[c], 5),
            "by_period": by,
            "overlap": round(float(np.minimum(a / max(a.sum(), 1), b / max(b.sum(), 1)).sum()), 4),
            "bins": _bins(rule, a, b, H[c], yh, F[c], yf, d.task),
            "shape": drift.terrain(X[c], wh, len(periods)),
            "drop_one": None,
            "from_date": c in d.days,
            "empty": [round(float(H[c].isna().mean()), 4), round(float(F[c].isna().mean()), 4)],
            "signal": _signal(d.task, rule, H[c], yh, F[c], yf),
        }
        if rule.number:
            x, z = H[c].dropna(), F[c].dropna()
            low, high = x.quantile([0.005, 0.995])
            row["middle"] = [_r(x.median()), _r(z.median())]
            row["beyond"] = round(float(((z < low) | (z > high)).mean()), 4) if len(z) else 0.0
        else:
            row["middle"] = None
            new = ~F[c].isin(rule.known) & F[c].notna()
            row["beyond"] = round(float(new.mean()), 4)
            row["new_values"] = [str(x)[:60] for x in F[c][new].value_counts().index[:4]]
        out.append(row)
    for row, q in zip(out, drift.holm([x["p"] for x in out])):
        row["p"] = q
    for row in out:
        row["essential"] = row["importance"] >= ESSENTIAL
        row["action"] = {"stable": "keep", "moving": "watch"}.get(row["level"]) or ("watch" if row["essential"] else "drop")
        row["reason"] = explain(row)
    return sorted(out, key=lambda x: (-x["psi"], x["name"]))


def _r(v: float) -> float:
    return float(f"{v:.5g}")


def explain(x: dict) -> str:
    """Why this feature is kept, watched or dropped."""
    if x["kind"] == "text" and x["beyond"] > 0.02:
        how = f"{x['beyond']:.0%} of the new rows have a value the model never saw"
    elif x["kind"] == "number" and x["beyond"] > 0.05:
        how = f"{x['beyond']:.0%} of the new values lie outside the range it learned"
    elif abs(x["empty"][1] - x["empty"][0]) > 0.05:
        how = f"Empty cells went from {x['empty'][0]:.0%} to {x['empty'][1]:.0%}"
    elif x["kind"] == "number" and x["middle"][0] != x["middle"][1]:
        how = f"The middle value went from {drift._show(x['middle'][0])} to {drift._show(x['middle'][1])}"
    else:
        how = "The mix of values changed"
    if x["level"] == "stable":
        return "It looks the same as in the training period." + (" Single periods differ, as they did before." if x["usual"] >= drift.DRIFTED else "")
    if x["level"] == "moving":
        return f"{how}. Not enough to act on yet."
    if x["usual"] >= 0.7 * x["psi"]:
        how += ", though it moved about as much inside the training period"
    if x["essential"]:
        return f"{how}. It carries {x['importance']:.0%} of the model’s skill, so dropping it would cost more than it saves."
    return f"{how}. The model hardly needs it, so it only adds risk."


def choose(found: list[dict]) -> dict:
    """The plan is made without looking at a single result from the future, only at how the features moved and what they were worth in the past."""
    drop = [x["name"] for x in found if x["action"] == "drop"]
    strict = [x["name"] for x in found if x["level"] == "drifted"]
    if len(drop) == len(found):
        drop = []
    return {"drop": drop, "keep": [x["name"] for x in found if x["name"] not in drop], "strict": strict if len(strict) < len(found) else []}


def _bins(rule: drift.Ruler, a: np.ndarray, b: np.ndarray, H: pd.Series, yh: np.ndarray, F: pd.Series, yf: np.ndarray, task: str) -> list[dict]:
    """Share of rows in each bin, then and now, with the average result in it."""
    if rule.number:
        v = H.dropna()
        e = [v.min(), *rule.edges, v.max()] if len(v) else [0, 0]
        names = [f"{drift._show(e[i])} to {drift._show(e[i + 1])}" if e[i] != e[i + 1] else drift._show(e[i]) for i in range(len(e) - 1)] + ["Empty"]
        if len(rule.edges):
            names[0], names[-2] = f"up to {drift._show(rule.edges[0])}", f"above {drift._show(rule.edges[-1])}"
    else:
        names = [str(k)[:60] for k in rule.top] + ["Other known values", "Never seen before", "Empty"]
    sh, sf = a / max(a.sum(), 1), b / max(b.sum(), 1)
    th = tf = [None] * len(a)
    if task != "multiclass":
        th, tf = (_means(rule.place(s), y, len(a)) for s, y in ((H, yh), (F, yf)))
    return [
        {"label": names[i], "then": round(float(sh[i]), 4), "now": round(float(sf[i]), 4), "result_then": th[i], "result_now": tf[i]}
        for i in range(len(a))
        if a[i] + b[i] > 0
    ]


def _means(place: np.ndarray, y: np.ndarray, size: int) -> list[float | None]:
    n, s = np.bincount(place, minlength=size), np.bincount(place, y, minlength=size)
    return [round(float(s[i] / n[i]), 5) if n[i] >= 20 else None for i in range(size)]


def _signal(task: str, rule: drift.Ruler, H: pd.Series, yh: np.ndarray, F: pd.Series, yf: np.ndarray) -> dict | None:
    """How well this feature predicts alone, then and now, if the lesson from the past is used both times. A fall means that the link to the result changed."""
    if task == "multiclass":
        return None
    a, b = rule.place(H), rule.place(F)

    def lesson(p: np.ndarray, y: np.ndarray) -> np.ndarray:
        n, s = np.bincount(p, minlength=rule.size), np.bincount(p, y, minlength=rule.size)
        return (s + 20 * y.mean()) / (n + 20)

    own = np.zeros(len(yh))
    for tr, te in folds(task, yh):
        own[te] = lesson(a[tr], yh[tr])[a[te]]
    then, now, could = score(task, yh, own), score(task, yf, lesson(a, yh)[b]), 0.0
    fresh = np.zeros(len(yf))
    for tr, te in folds(task, yf):
        fresh[te] = lesson(b[tr], yf[tr])[b[te]]
    could = score(task, yf, fresh)
    return {"then": round(then, 4), "now": round(now, 4), "could": round(could, 4)}


# Old against new ------------------------------------------------------------------------------


def _tell_apart(H: pd.DataFrame, F: pd.DataFrame, r: np.random.Generator, apart: list[str]) -> dict:
    """Train a model to guess if a row is old or new. 0.5 means nothing changed. 1.0 means the two never look alike."""
    n = min(10_000, len(H)), min(10_000, len(F))
    i, j = np.sort(r.choice(len(H), n[0], replace=False)), np.sort(r.choice(len(F), n[1], replace=False))
    X = pd.concat([H.iloc[i], F.iloc[j]], ignore_index=True)
    y = np.r_[np.zeros(n[0]), np.ones(n[1])]
    p = np.zeros(len(y))
    enc = Encoder().fit(X)
    A, cat = enc.transform(X), [c in enc.levels for c in X]
    tops = np.zeros(X.shape[1])

    def new() -> HistGradientBoostingClassifier:
        return HistGradientBoostingClassifier(
            max_iter=60,
            learning_rate=0.1,
            max_leaf_nodes=15,
            categorical_features=cat,
            random_state=SEED,
            early_stopping=False,
            class_weight="balanced",
        )

    for tr, te in folds("binary", y, 3):
        m = new().fit(A[tr], y[tr])
        p[te] = m.predict_proba(A[te])[:, 1]
        some = te if len(te) < 2500 else r.choice(te, 2500, replace=False)
        base = auc(y[some], m.predict_proba(A[some])[:, 1])
        for k in range(X.shape[1]):
            B = A[some].copy()
            B[:, k] = r.permutation(B[:, k])
            tops[k] += (base - auc(y[some], m.predict_proba(B)[:, 1])) / 3
    low, high = interval([auc(y, p, w) for w in draws(len(y), 100)])
    # Chance that a history row looks new, turned into a weight. Cut, so a few rows cannot take over.
    # Features that never overlap would give every old row the same weight, so they are left out here.
    use = np.array([c not in apart for c in X])
    w = np.ones(len(H))
    if use.any():
        m = HistGradientBoostingClassifier(
            max_iter=60,
            learning_rate=0.1,
            max_leaf_nodes=15,
            categorical_features=np.array(cat)[use],
            random_state=SEED,
            early_stopping=False,
            class_weight="balanced",
        ).fit(A[:, use], y)
        q = np.clip(m.predict_proba(enc.transform(H)[:, use])[:, 1], 0.02, 0.98)
        w = np.clip(q / (1 - q), 0.05, 20)
    order = np.argsort(-tops)[:5]
    return {
        "auc": round(auc(y, p), 4),
        "low": round(low, 4),
        "high": round(high, 4),
        "by": [X.columns[k] for k in order if tops[k] > 0.005],
        "_weight": w / w.mean(),
    }


# Retraining --------------------------------------------------------------------------------------


def _versions(
    d: Table,
    H: pd.DataFrame,
    F: pd.DataFrame,
    yh: np.ndarray,
    yf: np.ndarray,
    th: pd.Series,
    tf: pd.Series,
    found: list[dict],
    plan: dict,
    past_draws: np.ndarray,
    now: np.ndarray,
    now_draws: np.ndarray,
    Wf: np.ndarray,
    weight: np.ndarray,
    progress: Progress,
) -> tuple[list[dict], dict]:
    chances = {"all": now}
    past = {"all": float(np.mean(past_draws))}
    keep, hard = [c for c in H if c in plan["keep"]], [c for c in H if c not in plan["strict"]]
    todo: list[tuple[str, list[str]]] = []
    if plan["drop"]:
        todo.append(("plan", keep))
    if plan["strict"] and set(hard) != set(keep):
        todo.append(("strict", hard))
    for k, (name, cols) in enumerate(todo):
        progress(73 + 5 * k, "Retraining without the drifted features")
        chances[name] = Model(d.task).fit(H[cols], yh).predict(F[cols])
        past[name] = score(d.task, yh, out_of_fold(d.task, H[cols], yh)[0])
    progress(84, "Retraining with other remedies")
    chances["weighted"] = Model(d.task).fit(H, yh, weight).predict(F)
    late = np.arange(int(len(H) * 0.6), len(H))  # the newest 40% of the history
    if len(late) >= 200 and (d.task == "regression" or np.bincount(yh[late].astype(int), minlength=len(d.classes)).min() >= 10):
        chances["recent"] = Model(d.task).fit(H.iloc[late], yh[late]).predict(F)
    progress(89, "Finding the best score that is possible")
    fresh, _ = out_of_fold(d.task, F, yf)
    chances["fresh"] = fresh
    out = []
    for name, p in chances.items():
        v = np.array([score(d.task, yf, p, w) for w in Wf]) if name != "all" else now_draws
        low, high = interval(v - now_draws) if name != "all" else (0.0, 0.0)
        cols = keep if name == "plan" else hard if name == "strict" else list(H)
        out.append(
            {
                "id": name,
                "name": NAMES[name],
                "features": len(cols),
                **_num(score(d.task, yf, p), v),
                "past": round(past[name], 4) if name in past else None,
                "gain": round(score(d.task, yf, p) - score(d.task, yf, now), 4),
                "gain_low": round(low, 4),
                "gain_high": round(high, 4),
                **_error(d.task, yf, p),
            }
        )
    return out, chances


def _error(task: str, y: np.ndarray, p: np.ndarray) -> dict:
    """A second view: the typical error for numbers, the Brier score for two classes."""
    if task == "regression":
        return {"error": float(f"{np.abs(y - p).mean():.5g}"), "said": _r(p.mean())}
    return {"error": round(float(((y - p) ** 2).mean()), 5), "said": round(float(p.mean()), 5)} if task == "binary" else {"error": None, "said": None}


def _drop_one(
    d: Table,
    H: pd.DataFrame,
    F: pd.DataFrame,
    yh: np.ndarray,
    yf: np.ndarray,
    found: list[dict],
    base: float,
    now_draws: np.ndarray,
    Wf: np.ndarray,
    most: int = 8,
) -> None:
    """After the plan is fixed: what does the future say about each drifted feature? This checks the plan and does not change it."""
    for x in [x for x in found if x["level"] == "drifted"][:most]:
        cols = [c for c in H if c != x["name"]]
        if not cols:
            continue
        p = Model(d.task).fit(H[cols], yh).predict(F[cols])
        low, high = interval(np.array([score(d.task, yf, p, w) for w in Wf[:100]]) - now_draws[:100])
        x["drop_one"] = {"gain": round(score(d.task, yf, p) - base, 4), "low": round(low, 4), "high": round(high, 4)}


def health(s: dict, versions: list[dict], found: list[dict]) -> dict:
    """One word and one sentence for the whole scan."""
    drifted = sum(x["level"] == "drifted" for x in found)
    fell = s["high"] < 0
    plan = next((v for v in versions if v["id"] == "plan"), None)
    if fell and s["change"] < -0.05:
        state = "failing"
    elif fell and s["change"] < -0.005:
        state = "slipping"
    else:
        state = "shifting" if drifted else "steady"
    helps = None if not plan else "better" if plan["gain_low"] > 0 else "worse" if plan["gain_high"] < 0 else "same"
    return {"state": state, "drifted": drifted, "moving": sum(x["level"] == "moving" for x in found), "plan": helps}


def advice(s: dict, versions: list[dict], found: list[dict], level_now: float | None, said: float) -> dict:
    """What to do next, from the results on the future data. Always one clear recommendation."""
    v = {x["id"]: x for x in versions}
    plan, fresh, fell = v.get("plan"), v["fresh"], s["high"] < 0
    drop = [x["name"] for x in found if x["action"] == "drop"]
    names = (
        ", ".join(drop[:3]) + f" and {len(drop) - 3} more"
        if len(drop) > 3
        else " and ".join([", ".join(drop[:-1]), drop[-1]] if len(drop) > 1 else drop)
    )
    off = level_now is not None and abs(level_now - said) > 0.15 * max(abs(level_now), 1e-9)
    tail = ""
    if fresh["gain_low"] > 0 and (not plan or fresh["score"] - plan["score"] > 0.01):
        tail = f" New labels would lift it further, to {fresh['score']:.3f}."
    if plan and plan["gain_low"] > 0:
        return {
            "do": "plan",
            "title": "Retrain with the stable plan",
            "text": f"Without {names}, the model scores {plan['score']:.3f} on the new data instead of {v['all']['score']:.3f}.{tail}",
        }
    if fell and fresh["gain_low"] > 0:
        why = (
            f" The results themselves moved: the average is now {drift._show(level_now)} and the model still expects {drift._show(said)}."
            if off
            else ""
        )
        return {
            "do": "labels",
            "title": "Collect new labels and retrain",
            "text": f"Dropping features does not repair this model.{why} Trained on new data, it reaches {fresh['score']:.3f}.",
        }
    if plan and plan["gain_high"] >= 0:
        return {
            "do": "either",
            "title": "The stable plan is the safer choice",
            "text": f"Without {names}, the score stays about the same ({plan['score']:.3f} against {v['all']['score']:.3f}), and fewer things can go wrong later.",
        }
    if fell:
        return {
            "do": "watch",
            "title": "Keep the model and watch it closely",
            "text": "The score fell, but none of the remedies is clearly better. More rows in the test period would help to decide.",
        }
    return {"do": "nothing", "title": "No need to retrain", "text": "The score on the new data is in the range you would expect from the past."}


# New data against a finished scan -------------------------------------------------------------------


def check_batch(df: pd.DataFrame, setup: dict, result: dict, new: pd.DataFrame) -> dict:
    """Compare a fresh file with the history of a scan, and score it if it has results."""
    d = build(df, setup["target"], setup["time"])
    before, _ = split(d.t, setup["train_end"], setup.get("test_start"), setup.get("test_end"))
    h = _sample(before, HISTORY_ROWS, np.random.default_rng(SEED))
    cols = [x["name"] for x in result["features"]]
    H, yh = d.X.iloc[h][[c for c in d.X if c in cols]], d.y.iloc[h].to_numpy()
    lost = [c for c in cols if c not in new.columns]
    if len(lost) == len(cols):
        raise DataError("This file has none of the features of this scan. Check the column names.")
    t = to_time(new[setup["time"]]) if setup["time"] in new else pd.Series(pd.NaT, index=new.index)
    # The model has learned from these rows. Scoring them again would make it look better than it is.
    old = (t < pd.Timestamp(setup["train_end"])).to_numpy()
    if old.all():
        raise DataError(f"All rows in this file are from the training period, before {setup['train_end']}. Upload newer rows.")
    new, t = new[~old].reset_index(drop=True), t[~old].reset_index(drop=True)
    if len(new) < 30:
        raise DataError(f"Only {len(new)} rows in this file are newer than the training period. At least 30 are needed.")
    B, _, _ = features(new[[c for c in new.columns if c in cols]], [], t.fillna(t.min())) if len(new) else (new, [])
    N = pd.DataFrame(index=new.index)
    for c in H:
        if c not in new.columns:
            N[c] = np.nan if is_number(H[c]) else None
        elif is_number(H[c]):
            s = B[c] if c in B and is_number(B[c]) else pd.to_numeric(new[c], errors="coerce")
            N[c] = s.astype("float64")
        else:
            s = new[c]
            N[c] = (
                s.map(lambda v: None if v is None or v != v else str(int(v)) if isinstance(v, float) and v.is_integer() else str(v)).astype(object)
                if is_number(s)
                else s
            )
    rows = []
    for c in H:
        rule = drift.Ruler(H[c])
        b = rule.count(N[c])
        v = drift.psi(rule.base, b)
        was = next(x for x in result["features"] if x["name"] == c)
        rows.append(
            {
                "name": c,
                "psi": round(min(v, 9.99), 3),
                "level": drift.level(v),
                "before": was["psi"],
                "lost": c in lost,
                "importance": was["importance"],
            }
        )
    drop = set((setup.get("plan") or result["plan"])["drop"])
    keep = [c for c in H if c not in drop]
    scores = None
    said = Model(d.task).fit(H[keep], yh).predict(N[keep])
    if setup["target"] in new:
        y = _same_target(new[setup["target"]], df[setup["target"]], d)
        ok = y.notna().to_numpy()
        v = _safe(d.task, y[ok].to_numpy(), said[ok]) if ok.sum() else None
        if v is not None:
            low, high = interval([score(d.task, y[ok].to_numpy(), said[ok], w) for w in draws(int(ok.sum()), 200)])
            scores = {"score": v, "low": round(low, 4), "high": round(high, 4), "rows": int(ok.sum())}
    return {
        "rows": len(new),
        "old": int(old.sum()),
        "from": _day(t.min()) if t.notna().any() else None,
        "to": _day(t.max()) if t.notna().any() else None,
        "features": sorted(rows, key=lambda x: -x["psi"]),
        "lost": lost,
        "extra": [c for c in new.columns if c not in df.columns],
        "drifted": sum(x["level"] == "drifted" for x in rows),
        "moving": sum(x["level"] == "moving" for x in rows),
        "score": scores,
        "said": None if d.task == "multiclass" else round(float(said.mean()), 5),
    }


def _same_target(new: pd.Series, old: pd.Series, d: Table) -> pd.Series:
    """Read the results of the new file the way the scan read them."""
    if d.task == "regression":
        return pd.to_numeric(new, errors="coerce").astype("float64")

    def key(v: object) -> str:
        return str(int(v)) if isinstance(v, (float, np.floating)) and v == v and float(v).is_integer() else str(v)

    return new.map(lambda v: np.nan if v is None or v != v else {c: float(i) for i, c in enumerate(d.classes)}.get(key(v), np.nan)).astype("float64")
