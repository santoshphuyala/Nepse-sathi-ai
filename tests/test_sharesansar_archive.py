import base64
import json
import unittest
from unittest.mock import patch

import sharesansar_archive as archive


CSV = '''Symbol,Conf.,Open,High,Low,Close,LTP,Close - LTP,Close - LTP %,VWAP,Vol,Prev. Close,Turnover,Trans.,Diff,Range,Diff %,Range %,VWAP %,120 Days,180 Days,52 Weeks High,52 Weeks Low
NABIL,30.00,500.00,510.00,495.00,505.00,505.00,0.00,0.00,503.00,"1,234.00",500.00,"6,170,000.00",45,5.00,15.00,1.00,3.00,0.40,510.00,520.00,600.00,400.00
BAD,30.00,0,10,2,5,5,0,0,5,0,5,0,0,0,8,0,0,0,0,0,10,1
ZEROLTP,30.00,500,510,495,505,0,0,0,503,100,500,50000,10,5,15,1,3,0.4,510,520,600,400
'''


class Response:
    status_code = 200

    def __init__(self, body):
        self.body = body

    def __enter__(self):
        return self

    def __exit__(self, *_):
        return None

    def iter_bytes(self):
        yield self.body

    def raise_for_status(self):
        return None


class Client:
    def __init__(self, response, **kwargs):
        self.response = response
        self.kwargs = kwargs
        self.requested = []

    def __enter__(self):
        return self

    def __exit__(self, *_):
        return None

    def stream(self, method, url, **kwargs):
        self.requested.append((method, url, kwargs))
        return self.response


class SharesansarArchiveTests(unittest.TestCase):
    def setUp(self):
        archive.reset_cache_for_tests()

    def tearDown(self):
        archive.reset_cache_for_tests()

    def test_parses_and_validates_daily_ohlcv(self):
        rows = archive.parse_csv(CSV)
        self.assertEqual(len(rows), 1)
        self.assertEqual(rows[0]["symbol"], "NABIL")
        self.assertEqual(rows[0]["volume"], 1234)
        self.assertEqual(rows[0]["turnover"], 6170000)
        self.assertEqual(rows[0]["close"], 505)

    def test_fetches_only_exact_file_through_github_api_and_caches(self):
        raw = CSV.encode()
        metadata = {"type": "file", "path": "data/11_11_2026.csv", "encoding": "base64", "content": base64.b64encode(raw).decode()}
        body = json.dumps(metadata).encode()
        client = Client(Response(body))
        with patch.object(archive.httpx, "Client", side_effect=lambda **kw: (setattr(client, "kwargs", kw) or client)):
            result = archive.get_archive("2026-11-11")
            cached = archive.get_archive("2026-11-11")
        self.assertEqual(client.kwargs["verify"], True)
        self.assertFalse(client.kwargs["follow_redirects"])
        self.assertEqual(client.requested[0][1], archive.API_BASE + "/11_11_2026.csv")
        self.assertEqual(client.requested[0][2]["params"], {"ref": "main"})
        self.assertEqual(result["count"], 1)
        self.assertTrue(cached["cached"])
        self.assertIn("sourceUrl", result)

    def test_rejects_invalid_dates_and_missing_archive(self):
        with self.assertRaises(ValueError):
            archive.get_archive("2026-02-30")

        class Missing(Response):
            status_code = 404

        client = Client(Missing(b""))
        with patch.object(archive.httpx, "Client", side_effect=lambda **kw: client):
            with self.assertRaises(FileNotFoundError):
                archive.get_archive("2026-11-12")

    def test_github_token_is_sent_when_configured(self):
        raw = CSV.encode()
        metadata = {"type": "file", "path": "data/11_11_2026.csv", "encoding": "base64",
                    "content": base64.b64encode(raw).decode()}
        client = Client(Response(json.dumps(metadata).encode()))
        with patch.dict(archive.os.environ, {"GITHUB_TOKEN": "abc123"}), \
                patch.object(archive.httpx, "Client", side_effect=lambda **kw: (setattr(client, "kwargs", kw) or client)):
            archive.get_archive("2026-11-11")
        self.assertEqual(client.kwargs["headers"]["Authorization"], "Bearer abc123")


if __name__ == "__main__":
    unittest.main()
