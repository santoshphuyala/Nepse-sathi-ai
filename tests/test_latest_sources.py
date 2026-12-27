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
        with patch.object(latest, "_build_latest", side_effect=[good, {"fetchedAt": "x", "sources": [], "available": 0}]), patch.object(latest.time, "monotonic", side_effect=[1, 1, 4000, 4000, 4005]):
            self.assertFalse(latest.get_latest_sources()["cached"])
            result = latest.get_latest_sources()
            follow_up = latest.get_latest_sources()
        self.assertTrue(result["stale"])
        self.assertTrue(follow_up["stale"])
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

    def test_picks_newest_dated_file_from_directory_listing(self):
        entries = [
            {"type": "file", "path": "data/prices/prices_2026-12-18.json"},
            {"type": "file", "path": "data/prices/prices_2026-12-20.json"},
            {"type": "file", "path": "data/prices/README.md"},
            {"type": "dir", "path": "data/prices/archive"},
        ]
        with patch.object(latest, "_bounded_json", return_value=entries) as fetch:
            date, path = latest._latest_dated_file(object(), "o", "r", "data/prices", latest._PRICE_FILE)
        self.assertEqual(date, "2026-12-20")
        self.assertEqual(path, "data/prices/prices_2026-12-20.json")
        self.assertEqual(fetch.call_args[0][1], "https://api.github.com/repos/o/r/contents/data/prices")
        self.assertEqual(fetch.call_args[0][2], {"ref": latest.REF})
        for bad in ([{"type": "file", "path": "data/prices/README.md"}], {"type": "file"}):
            with patch.object(latest, "_bounded_json", return_value=bad):
                with self.assertRaises(ValueError):
                    latest._latest_dated_file(object(), "o", "r", "data/prices", latest._PRICE_FILE)

    def test_github_token_is_added_to_headers_when_configured(self):
        with patch.dict(latest.os.environ, {"GITHUB_TOKEN": "abc123"}):
            self.assertEqual(latest._headers()["Authorization"], "Bearer abc123")
        with patch.dict(latest.os.environ, {}, clear=True):
            self.assertNotIn("Authorization", latest._headers())

    def test_cached_reads_are_not_blocked_by_inflight_refresh(self):
        import threading
        started, release = threading.Event(), threading.Event()
        fresh = {"fetchedAt": "new", "sources": [{"id": "ok"}], "available": 1}

        def slow_build():
            started.set()
            self.assertTrue(release.wait(5))
            return fresh

        latest._cache = {"fetchedAt": "old", "sources": [], "available": 1}
        latest._cache_at = latest.time.monotonic()
        result = {}
        with patch.object(latest, "_build_latest", side_effect=slow_build):
            refresh = threading.Thread(target=lambda: result.update(refreshed=latest.get_latest_sources(force_refresh=True)))
            refresh.start()
            self.assertTrue(started.wait(5), "refresh did not start")
            reader = threading.Thread(target=lambda: result.update(hit=latest.get_latest_sources()))
            reader.start()
            reader.join(timeout=2)
            self.assertFalse(reader.is_alive(), "cached read blocked behind an in-flight refresh")
            release.set()
            refresh.join(timeout=5)
        self.assertFalse(refresh.is_alive())
        self.assertTrue(result["hit"]["cached"])
        self.assertFalse(result["refreshed"]["cached"])


if __name__ == "__main__":
    unittest.main()
