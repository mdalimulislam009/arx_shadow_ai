#!/usr/bin/env python3
"""
Pure-Python 5-Model API-JSON ML Ensemble Prediction Engine for Wingo 30S.

Parses full Wingo 30S API JSON fields (`issueNumber`, `number`, `colour`/`color`,
`premium`) and combines 5 models weighted by walk-forward accuracy over the
actual JSON history window:
1. Online L2-regularized Logistic Regression (lag, rolling, streak, parity, color, zigzag)
2. Blended Order-1 & Order-2 Markov Chain (Laplace-smoothed)
3. Categorical Naive Bayes (streak bucket, rolling ratio, parity, color group)
4. EWMA Momentum + Z-Score Mean Reversion
5. Order-3 N-Gram Pattern Matcher (exact suffix matches inside API JSON history)

Also reports honest walk-forward backtest metrics (`backtestWins`, `backtestTotal`,
`backtestRate`) computed strictly over the provided history without leakage.
"""

from __future__ import annotations

import json
import math
import sys
from typing import Any, Dict, List, Tuple

MAX_HISTORY = 120
BIG_DIGITS = (5, 6, 7, 8, 9)
SMALL_DIGITS = (0, 1, 2, 3, 4)


def sigmoid(z: float) -> float:
    if z >= 35.0:
        return 1.0 - 1e-15
    if z <= -35.0:
        return 1e-15
    return 1.0 / (1.0 + math.exp(-z))


def clamp(val: float, lo: float, hi: float) -> float:
    if val < lo:
        return lo
    if val > hi:
        return hi
    return val


def infer_color_code(num: int, raw_color: str) -> float:
    """Encode Wingo color (+1 green, -1 red, 0 violet/mixed)."""
    c = raw_color.lower().strip()
    if "violet" in c:
        return 0.0
    if "green" in c:
        return 1.0
    if "red" in c:
        return -1.0
    if num in (0, 5):
        return 0.0
    return 1.0 if num % 2 == 1 else -1.0


def parse_history(raw_history: Any) -> List[Tuple[int, int, float]]:
    """Return list of (issue_int, digit_0_to_9, color_code) sorted oldest -> newest."""
    if not isinstance(raw_history, list):
        return []
    seen = set()
    parsed: List[Tuple[int, int, float]] = []
    for item in raw_history[:MAX_HISTORY]:
        if not isinstance(item, dict):
            continue
        issue_raw = str(item.get("issueNumber", "")).strip()
        num_raw = str(item.get("number", "")).strip()
        if not issue_raw.isdigit() or not num_raw.isdigit():
            continue
        num = int(num_raw)
        if num < 0 or num > 9:
            continue
        issue_int = int(issue_raw)
        if issue_int in seen:
            continue
        seen.add(issue_int)
        raw_color = str(item.get("color") or item.get("colour") or "")
        parsed.append((issue_int, num, infer_color_code(num, raw_color)))
    parsed.sort(key=lambda pair: pair[0])
    return parsed


def compute_streak(labels: List[int]) -> int:
    if not labels:
        return 0
    last = labels[-1]
    count = 0
    for val in reversed(labels):
        if val == last:
            count += 1
        else:
            break
    return count if last == 1 else -count


def build_features(
    nums: List[int], labels: List[int], colors: List[float], idx: int
) -> List[float]:
    lag1 = float(labels[idx - 1]) * 2.0 - 1.0 if idx >= 1 else 0.0
    lag2 = float(labels[idx - 2]) * 2.0 - 1.0 if idx >= 2 else 0.0
    lag3 = float(labels[idx - 3]) * 2.0 - 1.0 if idx >= 3 else 0.0
    lag4 = float(labels[idx - 4]) * 2.0 - 1.0 if idx >= 4 else 0.0

    w5 = labels[max(0, idx - 5) : idx]
    w10 = labels[max(0, idx - 10) : idx]
    roll5 = (sum(w5) / len(w5) - 0.5) * 2.0 if w5 else 0.0
    roll10 = (sum(w10) / len(w10) - 0.5) * 2.0 if w10 else 0.0

    streak_scaled = clamp(compute_streak(labels[:idx]) / 5.0, -1.5, 1.5)

    alt_start = max(1, idx - 6)
    alt_pairs = idx - alt_start
    if alt_pairs > 0:
        flips = sum(1 for k in range(alt_start, idx) if labels[k] != labels[k - 1])
        alt_rate = (flips / alt_pairs - 0.5) * 2.0
    else:
        alt_rate = 0.0

    last_norm = (nums[idx - 1] / 4.5 - 1.0) if idx >= 1 else 0.0
    last_parity = 1.0 if (idx >= 1 and nums[idx - 1] % 2 == 1) else -1.0
    last_color = colors[idx - 1] if idx >= 1 else 0.0
    cw5 = colors[max(0, idx - 5) : idx]
    roll_color = sum(cw5) / len(cw5) if cw5 else 0.0

    return [
        lag1,
        lag2,
        lag3,
        lag4,
        roll5,
        roll10,
        streak_scaled,
        alt_rate,
        last_norm,
        last_parity,
        last_color,
        roll_color,
    ]


def train_and_predict_logreg(
    nums: List[int], labels: List[int], colors: List[float]
) -> float:
    n = len(labels)
    num_features = 12
    if n < 6:
        return 0.5

    start = 4
    weights = [0.0] * num_features
    bias = 0.0
    lr = 0.16
    reg = 0.14
    epochs = 45

    samples: List[Tuple[List[float], float]] = [
        (build_features(nums, labels, colors, i), float(labels[i]))
        for i in range(start, n)
    ]
    if not samples:
        return 0.5

    inv_m = 1.0 / len(samples)
    for _ in range(epochs):
        grad_w = [0.0] * num_features
        grad_b = 0.0
        for x, y in samples:
            z = bias + sum(w * xi for w, xi in zip(weights, x))
            err = sigmoid(z) - y
            grad_b += err
            for j in range(num_features):
                grad_w[j] += err * x[j]
        bias -= lr * (grad_b * inv_m)
        for j in range(num_features):
            weights[j] -= lr * (grad_w[j] * inv_m + reg * weights[j])

    x_next = build_features(nums, labels, colors, n)
    z_next = bias + sum(w * xi for w, xi in zip(weights, x_next))
    return clamp(sigmoid(z_next), 0.05, 0.95)


def predict_markov(labels: List[int]) -> float:
    n = len(labels)
    if n < 2:
        return 0.5

    c1 = [[1.0, 1.0], [1.0, 1.0]]
    for i in range(1, n):
        c1[labels[i - 1]][labels[i]] += 1.0
    last1 = labels[-1]
    p1 = c1[last1][1] / (c1[last1][0] + c1[last1][1])

    if n < 4:
        return clamp(p1, 0.05, 0.95)

    c2: Dict[Tuple[int, int], List[float]] = {
        (0, 0): [1.0, 1.0],
        (0, 1): [1.0, 1.0],
        (1, 0): [1.0, 1.0],
        (1, 1): [1.0, 1.0],
    }
    for i in range(2, n):
        key = (labels[i - 2], labels[i - 1])
        c2[key][labels[i]] += 1.0
    key_last = (labels[-2], labels[-1])
    total2 = c2[key_last][0] + c2[key_last][1]
    p2 = c2[key_last][1] / total2

    alpha = clamp((total2 - 2.0) / 8.0, 0.15, 0.65)
    return clamp((1.0 - alpha) * p1 + alpha * p2, 0.05, 0.95)


def predict_pattern_ngram(labels: List[int]) -> float:
    """Order-3 & Order-4 suffix pattern matcher over real API JSON history."""
    n = len(labels)
    if n < 6:
        return 0.5

    big_score = 1.0
    small_score = 1.0
    for order, weight in ((4, 2.0), (3, 1.3), (2, 0.7)):
        if n <= order:
            continue
        pattern = tuple(labels[-order:])
        for i in range(order, n):
            if tuple(labels[i - order : i]) == pattern:
                if labels[i] == 1:
                    big_score += weight
                else:
                    small_score += weight
    return clamp(big_score / (big_score + small_score), 0.05, 0.95)


def nb_state_features(
    nums: List[int], labels: List[int], colors: List[float], idx: int
) -> Tuple[str, str, str, str]:
    streak = compute_streak(labels[:idx])
    if streak >= 3:
        s_bin = "big_3p"
    elif streak >= 1:
        s_bin = "big_12"
    elif streak <= -3:
        s_bin = "sml_3p"
    elif streak <= -1:
        s_bin = "sml_12"
    else:
        s_bin = "none"

    window = labels[max(0, idx - 6) : idx]
    ratio = sum(window) / len(window) if window else 0.5
    r_bin = "high" if ratio >= 0.67 else ("low" if ratio <= 0.33 else "mid")
    p_bin = "odd" if (idx >= 1 and nums[idx - 1] % 2 == 1) else "even"
    c_val = colors[idx - 1] if idx >= 1 else 0.0
    c_bin = "green" if c_val > 0 else ("red" if c_val < 0 else "violet")
    return s_bin, r_bin, p_bin, c_bin


def predict_naive_bayes(
    nums: List[int], labels: List[int], colors: List[float]
) -> float:
    n = len(labels)
    if n < 5:
        return 0.5

    class_counts = [1.0, 1.0]
    feat_counts: List[Dict[Tuple[int, str], float]] = [{}, {}, {}, {}]
    vocab_sizes = [5, 3, 2, 3]

    for i in range(2, n):
        y = labels[i]
        class_counts[y] += 1.0
        feats = nb_state_features(nums, labels, colors, i)
        for fi, val in enumerate(feats):
            key = (y, val)
            feat_counts[fi][key] = feat_counts[fi].get(key, 0.0) + 1.0

    next_feats = nb_state_features(nums, labels, colors, n)
    log_probs = [0.0, 0.0]
    total_c = class_counts[0] + class_counts[1]
    for y in (0, 1):
        lp = math.log(class_counts[y] / total_c)
        for fi, val in enumerate(next_feats):
            count = feat_counts[fi].get((y, val), 0.0)
            lp += math.log((count + 1.0) / (class_counts[y] + vocab_sizes[fi]))
        log_probs[y] = lp

    return clamp(sigmoid(log_probs[1] - log_probs[0]), 0.05, 0.95)


def predict_ewma_reversion(labels: List[int]) -> float:
    n = len(labels)
    if n < 3:
        return 0.5

    decay = 0.72
    weighted_sum = 0.0
    weight_total = 0.0
    w = 1.0
    for val in reversed(labels):
        weighted_sum += w * val
        weight_total += w
        w *= decay
    ewma = weighted_sum / weight_total

    recent = labels[-10:]
    p_recent = sum(recent) / len(recent)
    se = math.sqrt(0.25 / max(1, len(recent)))
    z = (p_recent - 0.5) / se
    p_rev = sigmoid(-0.42 * z)

    streak = compute_streak(labels)
    streak_adj = 0.0
    if abs(streak) >= 3:
        streak_adj = -0.11 * math.copysign(min(abs(streak) - 2, 3), streak)

    p_ewma_trend = 0.5 + (ewma - 0.5) * 0.45
    return clamp(0.40 * p_ewma_trend + 0.60 * p_rev + streak_adj, 0.05, 0.95)


def walk_forward_eval(
    nums: List[int], labels: List[int], colors: List[float]
) -> Tuple[Dict[str, float], int, int]:
    """Evaluate sub-models and ensemble strictly walk-forward."""
    names = ("LogReg", "Markov", "NaiveBayes", "EWMA", "Pattern")
    default_acc = {name: 0.5 for name in names}
    n = len(labels)
    if n < 12:
        return default_acc, 0, 0

    eval_count = min(16, n - 8)
    start_idx = n - eval_count
    hits = {name: 0 for name in names}
    ens_hits = 0

    for i in range(start_idx, n):
        sn, sl, sc = nums[:i], labels[:i], colors[:i]
        actual = labels[i]
        probs = {
            "LogReg": train_and_predict_logreg(sn, sl, sc),
            "Markov": predict_markov(sl),
            "NaiveBayes": predict_naive_bayes(sn, sl, sc),
            "EWMA": predict_ewma_reversion(sl),
            "Pattern": predict_pattern_ngram(sl),
        }
        avg_p = sum(probs.values()) / len(probs)
        if (1 if avg_p >= 0.5 else 0) == actual:
            ens_hits += 1
        for name, p in probs.items():
            if (1 if p >= 0.5 else 0) == actual:
                hits[name] += 1

    accs = {name: round(hits[name] / eval_count, 4) for name in names}
    return accs, ens_hits, eval_count


def pick_top_digits(
    nums: List[int], predicted_type: str, period_seed: str
) -> Tuple[int, int]:
    pool = BIG_DIGITS if predicted_type == "BIG" else SMALL_DIGITS
    if not nums:
        return pool[0], pool[2]

    trans: Dict[int, float] = {d: 1.0 for d in pool}
    last_digit = nums[-1]
    for i in range(1, len(nums)):
        if nums[i - 1] == last_digit and nums[i] in trans:
            trans[nums[i]] += 1.0
    trans_total = sum(trans.values())

    window = nums[-30:]
    freq: Dict[int, float] = {d: 0.0 for d in pool}
    for d in window:
        if d in freq:
            freq[d] += 1.0
    expected = len(window) / 10.0

    seed_val = 2166136261
    for ch in period_seed:
        seed_val ^= ord(ch)
        seed_val = (seed_val * 16777619) & 0xFFFFFFFF

    scores: List[Tuple[float, int]] = []
    for idx, d in enumerate(pool):
        p_trans = trans[d] / trans_total
        gap_score = clamp((expected - freq[d]) / max(1.0, expected + 1.0), -0.5, 0.8)
        tie = ((seed_val >> (idx * 3)) & 0x7) / 1000.0
        score = 0.58 * p_trans + 0.42 * (0.5 + gap_score) + tie
        scores.append((score, d))

    scores.sort(key=lambda item: item[0], reverse=True)
    return scores[0][1], scores[1][1]


def run_prediction(payload: Dict[str, Any]) -> Dict[str, Any]:
    upcoming_period = str(payload.get("upcomingPeriod", "")).strip()
    if not upcoming_period.isdigit():
        upcoming_period = "0"

    parsed = parse_history(payload.get("history", []))
    nums = [pair[1] for pair in parsed]
    colors = [pair[2] for pair in parsed]
    labels = [1 if n >= 5 else 0 for n in nums]

    raw_preds = {
        "LogReg": train_and_predict_logreg(nums, labels, colors),
        "Markov": predict_markov(labels),
        "NaiveBayes": predict_naive_bayes(nums, labels, colors),
        "EWMA": predict_ewma_reversion(labels),
        "Pattern": predict_pattern_ngram(labels),
    }

    accuracies, bt_wins, bt_total = walk_forward_eval(nums, labels, colors)

    temp = 3.2
    exp_weights = {name: math.exp(temp * (accuracies[name] - 0.5)) for name in raw_preds}
    w_sum = sum(exp_weights.values())
    norm_weights = {name: exp_weights[name] / w_sum for name in raw_preds}

    p_big = clamp(
        sum(norm_weights[name] * raw_preds[name] for name in raw_preds), 0.05, 0.95
    )

    if abs(p_big - 0.5) < 0.002:
        predicted_type = "BIG" if (int(upcoming_period[-1]) % 2 == 0) else "SMALL"
    else:
        predicted_type = "BIG" if p_big >= 0.5 else "SMALL"

    num1, num2 = pick_top_digits(nums, predicted_type, upcoming_period)

    prob = p_big if predicted_type == "BIG" else (1.0 - p_big)
    confidence_str = f"{prob * 100.0:.1f}"

    big_ratio = round(sum(labels) / len(labels), 3) if labels else 0.5
    streak = compute_streak(labels)

    models_out = [
        {
            "name": name,
            "pBig": round(raw_preds[name], 3),
            "weight": round(norm_weights[name], 3),
            "accuracy": round(accuracies[name], 3),
        }
        for name in ("LogReg", "Markov", "NaiveBayes", "EWMA", "Pattern")
    ]

    return {
        "period": upcoming_period,
        "type": predicted_type,
        "num1": num1,
        "num2": num2,
        "confidence": confidence_str,
        "engine": "python-ml",
        "mlDetails": {
            "modelName": "Python ML v2 (JSON)",
            "pBig": round(p_big, 3),
            "probability": round(prob, 3),
            "sampleSize": len(nums),
            "streak": streak,
            "bigRatio": big_ratio,
            "backtestWins": bt_wins,
            "backtestTotal": bt_total,
            "backtestRate": round((bt_wins / bt_total) * 100, 1) if bt_total > 0 else 0.0,
            "models": models_out,
        },
    }


def main() -> int:
    try:
        raw = sys.stdin.read()
        payload = json.loads(raw) if raw.strip() else {}
        if not isinstance(payload, dict):
            raise ValueError("Input JSON must be an object")
        sys.stdout.write(json.dumps(run_prediction(payload)))
        return 0
    except Exception as exc:
        sys.stderr.write(f"ML engine error: {exc}\n")
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
