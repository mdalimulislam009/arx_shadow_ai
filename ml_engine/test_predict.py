#!/usr/bin/env python3
"""Unit tests for the pure-Python 5-model API-JSON ML prediction engine."""

import unittest

from predict import parse_history, run_prediction


class TestPredictEngine(unittest.TestCase):
    def test_empty_history_returns_valid_signal(self):
        out = run_prediction({"upcomingPeriod": "20261222100050001", "history": []})
        self.assertEqual(out["engine"], "python-ml")
        self.assertIn(out["type"], ("BIG", "SMALL"))
        self.assertNotEqual(out["num1"], out["num2"])
        self.assertEqual(out["mlDetails"]["sampleSize"], 0)
        self.assertEqual(len(out["mlDetails"]["models"]), 5)

    def test_deterministic_and_class_consistent_digits(self):
        history = [
            {
                "issueNumber": str(20261222100050000 + i),
                "number": str((i * 7 + 3) % 10),
                "colour": "green" if i % 2 else "red",
            }
            for i in range(40)
        ]
        payload = {"upcomingPeriod": "20261222100050040", "history": history}
        r1 = run_prediction(payload)
        r2 = run_prediction(payload)
        self.assertEqual(r1, r2)
        if r1["type"] == "BIG":
            self.assertTrue(5 <= r1["num1"] <= 9 and 5 <= r1["num2"] <= 9)
        else:
            self.assertTrue(0 <= r1["num1"] <= 4 and 0 <= r1["num2"] <= 4)
        self.assertNotEqual(r1["num1"], r1["num2"])
        self.assertEqual(r1["mlDetails"]["sampleSize"], 40)
        self.assertGreater(r1["mlDetails"]["backtestTotal"], 0)

        weight_sum = sum(m["weight"] for m in r1["mlDetails"]["models"])
        self.assertAlmostEqual(weight_sum, 1.0, places=2)

    def test_parse_history_filters_invalid_and_dedupes(self):
        raw = [
            {"issueNumber": "102", "number": "9", "color": "green"},
            {"issueNumber": "102", "number": "2"},
            {"issueNumber": "bad", "number": "5"},
            {"issueNumber": "101", "number": "12"},
            {"issueNumber": "100", "number": "3", "colour": "red"},
            "not-a-dict",
        ]
        parsed = parse_history(raw)
        self.assertEqual([(p[0], p[1]) for p in parsed], [(100, 3), (102, 9)])

    def test_long_big_streak_applies_reversion_pressure(self):
        history = [
            {
                "issueNumber": str(20261222100050000 + i),
                "number": "8" if i >= 20 else ("2" if i == 19 else str(i % 10)),
            }
            for i in range(28)
        ]
        out = run_prediction({"upcomingPeriod": "20261222100050028", "history": history})
        self.assertEqual(out["mlDetails"]["streak"], 8)
        self.assertEqual(out["engine"], "python-ml")
        self.assertGreaterEqual(out["mlDetails"]["probability"], 0.5)
        self.assertLessEqual(out["mlDetails"]["probability"], 0.95)


if __name__ == "__main__":
    unittest.main()
