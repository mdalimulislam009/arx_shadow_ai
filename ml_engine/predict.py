#!/usr/bin/env python3
"""
Pure-Python ML Ensemble Prediction Engine for Wingo 30S.

Uses only the Python standard library (zero external dependencies) so it runs
reliably in any container or deployment environment.

Models combined via walk-forward accuracy-weighted meta-ensemble:
1. Online L2-regularized Logistic Regression (lag, rolling mean, streak, parity, zigzag)
2. Blended Order-1 & Order-2 Markov Chain (with Laplace smoothing)
3. Categorical Naive Bayes (streak bucket, rolling ratio bucket, last parity)
4. Exponentially-Weighted Moving Average (EWMA) + mean-reversion z-score

Digit selection scores digits within the predicted class ([5..9] for BIG,
[0..4] for SMALL) using a Laplace-smoothed digit transition matrix combined
with a recency-weighted frequency gap (mean-reversion) score.

Input (stdin JSON):
  {
    "upcomingPeriod": "20261222100050124",
    "history": [
      {"issueNumber": "20261222100050123", "number": "7"},
      ...  # newest first OR arbitrary order (sorted ascending by issueNumber internally)
    ]
  }

Output (stdout JSON):
  {
    "period": "...",
    "type": "BIG" | "SMALL",
    "num1": 5..9 | 0..4,
    "num2": 5..9 | 0..4,
    "confidence": "61.4",
    "engine": "python-ml",
    "mlDetails": {
      "modelName": "Ensemble v1 (Python 3)",
      "pBig": 0.614,
      "probability": 0.614,
      "sampleSize": 50,
      "streak": -2,
      "bigRatio": 0.46,
      "models": [
        {"name": "LogReg", "pBig": 0.63, "weight": 0.28, "accuracy": 0.56},
        {"name": "Markov", "pBig": 0.58, "weight": 0.25, "accuracy": 0.54},
        {"name": "NaiveBayes", "pBig": 0.60, "weight": 0.24, "accuracy": 0.52},
        {"name": "EWMA", "pBig": 0.64, "weight": 0.23, "accuracy": 0.50}
      ]
    }
  }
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


def parse_history(raw_history: Any) -> List[Tuple[int, int]]:
    """Return list of (issue_int, digit_0_to_9) sorted oldest -> newest."""
    if not isinstance(raw_history, list):
        return []
    seen = set()
    parsed: List[Tuple[int, int]] = []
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
        parsed.append((issue_int, num))
    parsed.sort(key=lambda pair: pair[0])
    return parsed


def compute_streak(labels: List[int]) -> int:
    """Signed streak at the end of labels (+k for k BIGs, -k for k SMALLs)."""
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


def build_features(nums: List[int], labels: List[int], idx: int) -> List[float]:
    """Build numeric feature vector strictly from indices < idx (no leakage)."""
    lag1 = float(labels[idx - 1]) * 2.0 - 1.0 if idx >= 1 else 0.0
    lag2 = float(labels[idx - 2]) * 2.0 - 1.0 if idx >= 2 else 0.0
    lag3 = float(labels[idx - 3]) * 2.0 - 1.0 if idx >= 3 else 0.0
    lag4 = float(labels[idx - 4]) * 2.0 - 1.0 if idx >= 4 else 0.0

    w5 = labels[max(0, idx - 5) : idx]
    w10 = labels[max(0, idx - 10) : idx]
    roll5 = (sum(w5) / len(w5) - 0.5) * 2.0 if w5 else 0.0
    roll10 = (sum(w10) / len(w10) - 0.5) * 2.0 if w10 else 0.0

    streak_val = compute_streak(labels[:idx])
    streak_scaled = clamp(streak_val / 5.0, -1.5, 1.5)

    # Alternation (zig-zag) rate over last 6 transitions
    alt_start = max(1, idx - 6)
    alt_pairs = idx - alt_start
    if alt_pairs > 0:
        flips = sum(1 for k in range(alt_start, idx) if labels[k] != labels[k - 1])
        alt_rate = (flips / alt_pairs - 0.5) * 2.0
    else:
        alt_rate = 0.0

    last_norm = (nums[idx - 1] / 4.5 - 1.0) if idx >= 1 else 0.0
    last_parity = 1.0 if (idx >= 1 and nums[idx - 1] % 2 == 1) else -1.0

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
    ]


def train_and_predict_logreg(nums: List[int], labels: List[int]) -> float:
    """L2-regularized Logistic Regression trained with gradient descent."""
    n = len(labels)
    num_features = 10
    if n < 6:
        return 0.5

    start = 4
    weights = [0.0] * num_features
    bias = 0.0
    lr = 0.18
    reg = 0.12
    epochs = 45

    samples: List[Tuple[List[float], float]] = [
        (build_features(nums, labels, i), float(labels[i])) for i in range(start, n)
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

    x_next = build_features(nums, labels, n)
    z_next = bias + sum(w * xi for w, xi in zip(weights, x_next))
    return clamp(sigmoid(z_next), 0.05, 0.95)


def predict_markov(labels: List[int]) -> float:
    """Order-1 & Order-2 blended Markov Chain with Laplace smoothing."""
    n = len(labels)
    if n < 2:
        return 0.5

    # Order-1 counts: c1[prev][curr]
    c1 = [[1.0, 1.0], [1.0, 1.0]]
    for i in range(1, n):
        c1[labels[i - 1]][labels[i]] += 1.0
    last1 = labels[-1]
    p1 = c1[last1][1] / (c1[last1][0] + c1[last1][1])

    if n < 4:
        return clamp(p1, 0.05, 0.95)

    # Order-2 counts: c2[(prev2, prev1)][curr]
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

    # Confidence weight for order-2 increases with sample count in that state
    alpha = clamp((total2 - 2.0) / 8.0, 0.15, 0.65)
    return clamp((1.0 - alpha) * p1 + alpha * p2, 0.05, 0.95)


def nb_state_features(nums: List[int], labels: List[int], idx: int) -> Tuple[str, str, str]:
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
    if ratio >= 0.67:
        r_bin = "high"
    elif ratio <= 0.33:
        r_bin = "low"
    else:
        r_bin = "mid"

    p_bin = "odd" if (idx >= 1 and nums[idx - 1] % 2 == 1) else "even"
    return s_bin, r_bin, p_bin


def predict_naive_bayes(nums: List[int], labels: List[int]) -> float:
    """Categorical Naive Bayes classifier with Laplace smoothing."""
    n = len(labels)
    if n < 5:
        return 0.5

    class_counts = [1.0, 1.0]
    feat_counts: List[Dict[Tuple[int, str], float]] = [{}, {}, {}]
    vocab_sizes = [5, 3, 2]

    for i in range(2, n):
        y = labels[i]
        class_counts[y] += 1.0
        feats = nb_state_features(nums, labels, i)
        for fi, val in enumerate(feats):
            key = (y, val)
            feat_counts[fi][key] = feat_counts[fi].get(key, 0.0) + 1.0

    next_feats = nb_state_features(nums, labels, n)
    log_probs = [0.0, 0.0]
    total_c = class_counts[0] + class_counts[1]
    for y in (0, 1):
        lp = math.log(class_counts[y] / total_c)
        for fi, val in enumerate(next_feats):
            count = feat_counts[fi].get((y, val), 0.0)
            lp += math.log((count + 1.0) / (class_counts[y] + vocab_sizes[fi]))
        log_probs[y] = lp

    # Numerically stable softmax for P(BIG)
    diff = log_probs[1] - log_probs[0]
    return clamp(sigmoid(diff), 0.05, 0.95)


def predict_ewma_reversion(labels: List[int]) -> float:
    """EWMA momentum + z-score mean reversion blended estimator."""
    n = len(labels)
    if n < 3:
        return 0.5

    # Exponentially weighted average (more weight on recent draws)
    decay = 0.72
    weighted_sum = 0.0
    weight_total = 0.0
    w = 1.0
    for val in reversed(labels):
        weighted_sum += w * val
        weight_total += w
        w *= decay
    ewma = weighted_sum / weight_total

    # Recent-10 z-score mean reversion term
    recent = labels[-10:]
    p_recent = sum(recent) / len(recent)
    se = math.sqrt(0.25 / max(1, len(recent)))
    z = (p_recent - 0.5) / se
    p_rev = sigmoid(-0.42 * z)

    # Streak damping / reversion pressure for runs >= 3
    streak = compute_streak(labels)
    streak_adj = 0.0
    if abs(streak) >= 3:
        streak_adj = -0.11 * math.copysign(min(abs(streak) - 2, 3), streak)

    p_ewma_trend = 0.5 + (ewma - 0.5) * 0.45
    blended = 0.40 * p_ewma_trend + 0.60 * p_rev + streak_adj
    return clamp(blended, 0.05, 0.95)


def walk_forward_accuracy(nums: List[int], labels: List[int]) -> Dict[str, float]:
    """Compute lightweight walk-forward accuracy over the most recent draws."""
    n = len(labels)
    default_acc = {"LogReg": 0.5, "Markov": 0.5, "NaiveBayes": 0.5, "EWMA": 0.5}
    if n < 12:
        return default_acc

    eval_count = min(14, n - 8)
    start_idx = n - eval_count
    hits = {"LogReg": 0, "Markov": 0, "NaiveBayes": 0, "EWMA": 0}

    for i in range(start_idx, n):
        sub_nums = nums[:i]
        sub_labels = labels[:i]
        actual = labels[i]
        preds = {
            "LogReg": 1 if train_and_predict_logreg(sub_nums, sub_labels) >= 0.5 else 0,
            "Markov": 1 if predict_markov(sub_labels) >= 0.5 else 0,
            "NaiveBayes": 1 if predict_naive_bayes(sub_nums, sub_labels) >= 0.5 else 0,
            "EWMA": 1 if predict_ewma_reversion(sub_labels) >= 0.5 else 0,
        }
        for name, pred in preds.items():
            if pred == actual:
                hits[name] += 1

    return {name: round(hits[name] / eval_count, 4) for name in hits}


def pick_top_digits(nums: List[int], predicted_type: str, period_seed: str) -> Tuple[int, int]:
    """Score digits in the predicted class using transition + recency-gap frequency."""
    pool = BIG_DIGITS if predicted_type == "BIG" else SMALL_DIGITS
    if not nums:
        return pool[0], pool[2]

    # Transition counts P(next | prev) with Laplace smoothing
    trans: Dict[int, float] = {d: 1.0 for d in pool}
    last_digit = nums[-1]
    for i in range(1, len(nums)):
        if nums[i - 1] == last_digit and nums[i] in trans:
            trans[nums[i]] += 1.0
    trans_total = sum(trans.values())

    # Frequency gap (favors slightly overdue digits within the pool)
    window = nums[-30:]
    freq: Dict[int, float] = {d: 0.0 for d in pool}
    for d in window:
        if d in freq:
            freq[d] += 1.0
    expected = len(window) / 10.0

    # Tiny deterministic tie-breaker from upcomingPeriod hash
    seed_val = 2166136261
    for ch in period_seed:
        seed_val ^= ord(ch)
        seed_val = (seed_val * 16777619) & 0xFFFFFFFF

    scores: List[Tuple[float, int]] = []
    for idx, d in enumerate(pool):
        p_trans = trans[d] / trans_total
        gap_score = clamp((expected - freq[d]) / max(1.0, expected + 1.0), -0.5, 0.8)
        tie = (((seed_val >> (idx * 3)) & 0x7) / 1000.0)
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
    labels = [1 if n >= 5 else 0 for n in nums]

    p_logreg = train_and_predict_logreg(nums, labels)
    p_markov = predict_markov(labels)
    p_nb = predict_naive_bayes(nums, labels)
    p_ewma = predict_ewma_reversion(labels)

    accuracies = walk_forward_accuracy(nums, labels)

    raw_preds = {
        "LogReg": p_logreg,
        "Markov": p_markov,
        "NaiveBayes": p_nb,
        "EWMA": p_ewma,
    }

    # Softmax accuracy-weighted meta-ensemble (temperature keeps weights balanced)
    temp = 3.0
    exp_weights = {name: math.exp(temp * (accuracies[name] - 0.5)) for name in raw_preds}
    w_sum = sum(exp_weights.values())
    norm_weights = {name: exp_weights[name] / w_sum for name in raw_preds}

    p_big = sum(norm_weights[name] * raw_preds[name] for name in raw_preds)
    p_big = clamp(p_big, 0.05, 0.95)

    # Tie-break cleanly on upcomingPeriod if almost exactly 0.50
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
        for name in ("LogReg", "Markov", "NaiveBayes", "EWMA")
    ]

    return {
        "period": upcoming_period,
        "type": predicted_type,
        "num1": num1,
        "num2": num2,
        "confidence": confidence_str,
        "engine": "python-ml",
        "mlDetails": {
            "modelName": "Python ML Ensemble",
            "pBig": round(p_big, 3),
            "probability": round(prob, 3),
            "sampleSize": len(nums),
            "streak": streak,
            "bigRatio": big_ratio,
            "models": models_out,
        },
    }


def main() -> int:
    try:
        raw = sys.stdin.read()
        if not raw.strip():
            payload: Dict[str, Any] = {}
        else:
            loaded = json.loads(raw)
            if not isinstance(loaded, dict):
                raise ValueError("Input JSON must be an object")
            payload = loaded
        result = run_prediction(payload)
        sys.stdout.write(json.dumps(result))
        return 0
    except Exception as exc:
        sys.stderr.write(f"ML engine error: {exc}\n")
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
