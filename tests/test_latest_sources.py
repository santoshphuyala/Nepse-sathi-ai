import base64
import json
import unittest
from unittest.mock import patch

import latest_sources as latest


class Response:
    def __init__(self, payload):
        self.content = json.dumps(payload).encode()
    def raise_for_status(self):
        pass
    def json(self):
        return json.loads(self.content)


class NormalizeTests(unittest.TestCase):
    def test_normalizes_and_rejects_bad_rows(self):
        rows = latest.normalize_rows([
            {"symbol": "nabil", "date": "2026-12-20", "ltp": "0", "close": "501", "qty": "1,200", "percent_change": "1.2%"},
            {"symbol": "bad!", "date": "2026-12-20", "ltp": 3},
            {"symbol": "X", "date": "2026-12-20", "ltp": "NaN"},
        ])
        self.assertEqual(len(rows), 1)
        self.assertEqual(rows[0]["symbol"], "NABIL")
        self.assertEqual(rows[0]["ltp"], 501)
        self.assertEqual(rows[0]["volume"], 1200)
        self.assertEqual(rows[0]["pctChange"], 1.2)

    def test_rejects_excessive_rows(self):
        with self.assertRaises(ValueError):
            latest.normalize_rows([{}] * (latest.MAX_ROWS + 1))

    def test_requires_valid_data(self):
        with self.assertRaises(ValueError):
            latest.normalize_rows([{"symbol": "NABIL", "date": "bad", "ltp": 10}])


class CacheTests(unittest.TestCase):
    def tearDown(self):
        latest.reset_cache_for_tests()

    def test_partial_source_failure_does_not_hide_successful_feeds(self):
        with patch.object(latest, "_PROVIDERS", (lambda: {"id": "ok"}, lambda: (_ for _ in ()).throw(RuntimeError()))):
            result = latest._build_latest()
        self.assertEqual(result["available"], 1)
        self.assertTrue(result["sources"][1]["error"])

    def test_failed_refresh_serves_last_good_cache(self):
        good = {"fetchedAt": "2026-12-20T00:00:00+00:00", "sources": [{"id": "ok"}], "available": 1}
        with patch.object(latest, "_build_latest", side_effect=[good, {"fetchedAt": "x", "sources": [], "available": 0}]), patch.object(latest.time, "monotonic", side_effect=[1, 1, 4000, 4000]):
            self.assertFalse(latest.get_latest_sources()["cached"])
            result = latest.get_latest_sources()
        self.assertTrue(result["stale"])
        self.assertEqual(result["sources"], good["sources"])

    def test_force_refresh_bypasses_valid_cache(self):
        cached = {"fetchedAt": "old", "sources": [], "available": 1}
        fresh = {"fetchedAt": "new", "sources": [], "available": 1}
        latest._cache, latest._cache_at = cached, latest.time.monotonic()
        with patch.object(latest, "_build_latest", return_value=fresh) as build:
            result = latest.get_latest_sources(force_refresh=True)
        build.assert_called_once()
        self.assertEqual(result["fetchedAt"], "new")

    def test_contents_response_checked_and_decoded(self):
        payload = {"type": "file", "path": "x.json", "encoding": "base64", "content": base64.b64encode(b"{}").decode(), "html_url": "https://github.com/a/b/blob/main/x.json"}
        with patch.object(latest, "_bounded_json", return_value=payload):
            data, url = latest._contents(object(), "a", "b", "x.json", "main")
        self.assertEqual(data, b"{}")
        self.assertIn("github.com/a/b", url)

    def test_rejects_wrong_source_path(self):
        with patch.object(latest, "_bounded_json", return_value={"type": "file", "path": "wrong", "encoding": "base64", "content": "", "html_url": "https://github.com/a/b/blob/main/wrong"}):
            with self.assertRaises(ValueError):
                latest._contents(object(), "a", "b", "x.json", "main")


if __name__ == "__main__":
    unittest.main()
