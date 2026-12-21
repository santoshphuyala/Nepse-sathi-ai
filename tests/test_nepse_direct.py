import unittest
from unittest.mock import patch

import nepse_direct


class DirectNepseTests(unittest.TestCase):
    def setUp(self):
        nepse_direct.reset_cache_for_tests()

    def tearDown(self):
        nepse_direct.reset_cache_for_tests()

    def test_decodes_website_scrambled_public_token(self):
        runtime, module = nepse_direct._token_parser()
        salts = [1, 2, 3, 4, 5]
        indices = [runtime.invocate(module, "cdx", salts)[0], runtime.invocate(module, "rdx", [1, 2, 4, 3, 5])[0], runtime.invocate(module, "bdx", [1, 2, 4, 3, 5])[0], runtime.invocate(module, "ndx", [1, 2, 4, 3, 5])[0], runtime.invocate(module, "mdx", [1, 2, 4, 3, 5])[0]]
        expected = "token-with-enough-length-" + "x" * 120
        scrambled = expected
        for i in sorted(indices):
            scrambled = scrambled[:i] + "z" + scrambled[i:]
        payload = {f"salt{i+1}": salt for i, salt in enumerate(salts)}
        payload.update(accessToken=scrambled, refreshToken="refresh")
        self.assertEqual(nepse_direct._decode_tokens(payload), expected)

    def test_public_api_endpoints_are_fixed_and_disclosed(self):
        self.assertEqual(nepse_direct.BASE_URL, "https://www.nepalstock.com.np")
        self.assertEqual(nepse_direct.ENDPOINTS, {
            "index": "/api/nots/nepse-index",
            "summary": "/api/nots/market-summary/",
            "indices": "/api/nots/index",
        })

    def test_fetch_uses_only_fixed_nepse_paths_with_verified_tls(self):
        class Response:
            def __init__(self, url):
                self.url = url
                self.content = b"{}"

            def raise_for_status(self):
                return None

            def json(self):
                return {"token": "challenge"} if self.url.endswith("/api/authenticate/prove") else {"path": self.url.rsplit("/api/", 1)[-1]}

        class Client:
            def __init__(self, **kwargs):
                self.kwargs = kwargs
                self.calls = []

            def __enter__(self):
                return self

            def __exit__(self, *_):
                return None

            def get(self, url, **kwargs):
                self.calls.append((url, kwargs))
                return Response(url)

        client = Client()
        client_options = {}
        with patch.object(nepse_direct.httpx, "Client", side_effect=lambda **kw: (client_options.update(kw) or client)), patch.object(nepse_direct, "_decode_tokens", return_value="decoded-token"):
            result = nepse_direct._fetch()
        self.assertIs(client_options["verify"], True)
        self.assertFalse(client_options["follow_redirects"])
        self.assertEqual([url for url, _ in client.calls], [
            nepse_direct.BASE_URL + "/api/authenticate/prove",
            *(nepse_direct.BASE_URL + path for path in nepse_direct.ENDPOINTS.values()),
        ])
        self.assertEqual(client.calls[1][1]["headers"]["Authorization"], "Salter decoded-token")
        self.assertEqual(result["endpoints"], nepse_direct.ENDPOINTS)

    def test_returns_successful_data_and_serves_cache(self):
        snapshot = {"source": "NEPSE website API", "data": {"index": []}, "stale": False}
        with patch.object(nepse_direct, "_fetch", return_value=snapshot) as fetch:
            first = nepse_direct.get_public_snapshot()
            second = nepse_direct.get_public_snapshot()
        self.assertFalse(first["cached"])
        self.assertTrue(second["cached"])
        self.assertEqual(first["data"], second["data"])
        fetch.assert_called_once()

    def test_returns_marked_stale_snapshot_after_refresh_failure(self):
        good = {"source": "NEPSE website API", "data": {}, "stale": False}
        with patch.object(nepse_direct, "_fetch", side_effect=[good, OSError("upstream offline")]):
            nepse_direct.get_public_snapshot()
            nepse_direct._cached_at -= nepse_direct.CACHE_SECONDS + 1
            stale = nepse_direct.get_public_snapshot()
        self.assertTrue(stale["stale"])
        self.assertIn("Refresh failed", stale["warning"])

    def test_does_not_hide_failure_without_a_previous_snapshot(self):
        with patch.object(nepse_direct, "_fetch", side_effect=OSError("upstream offline")):
            with self.assertRaisesRegex(RuntimeError, "temporarily unavailable"):
                nepse_direct.get_public_snapshot()

    def test_wasm_asset_matches_readme_sha256(self):
        # The README documents this exact hash as the asset's provenance proof.
        import hashlib
        from pathlib import Path
        wasm = Path(__file__).resolve().parents[1] / "static" / "vendor" / "nepse" / "css.wasm"
        self.assertEqual(
            hashlib.sha256(wasm.read_bytes()).hexdigest(),
            "b4fcbf19e5ca67989d1ec45d59793dd6222b2e54a49915a7278f4c40bfedd4ec",
        )


if __name__ == "__main__":
    unittest.main()
