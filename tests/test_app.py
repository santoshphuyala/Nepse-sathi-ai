import io
import zipfile
from concurrent.futures import ThreadPoolExecutor

import pandas as pd
import pytest
from fastapi import Request
from fastapi.testclient import TestClient

import main


def archive(files):
    out = io.BytesIO()
    with zipfile.ZipFile(out, 'w') as z:
        for name, content in files.items():
            z.writestr('repo/data/company-wise/' + name + '.csv', content)
    return out.getvalue()


def prices(start='2025-01-01', count=70, amount=1000000):
    return pd.DataFrame({
        'published_date': pd.date_range(start, periods=count).strftime('%Y-%m-%d'),
        'close': [100 + i for i in range(count)],
        'high': [102 + i for i in range(count)],
        'low': [99 + i for i in range(count)],
        'traded_quantity': [1000] * count,
        'traded_amount': [amount] * count,
    })


@pytest.fixture(autouse=True)
def reset(monkeypatch):
    monkeypatch.setenv('NEPSE_API_TOKEN', 'test-token')
    monkeypatch.setattr(main, 'SNAPSHOT', {'date': None, 'stocks': {}, 'history': {}})
    main.requests_seen.clear()


def test_analysis_and_history():
    info, history = main.analyse(prices())
    assert info['price'] == 169
    assert info['signal'] == 'BUY'
    assert info['rsi'] == 100
    assert info['stop'] < info['price'] < info['target']
    assert len(history) == 70
    assert history[0]['d'] == '2025-01-01'
    assert history[0]['s'] is None
    assert history[-1]['s'] == pytest.approx(159.5)


def test_load_validates_filters_and_deduplicates():
    df = prices()
    df.loc[0, 'close'] = 0
    df = pd.concat([df, df.iloc[[-1]]])
    snap = main.load(archive({'NABIL': df.to_csv(index=False), 'BROKEN': 'bad,data\n1,2',
                              'STALE': prices('2024-01-01').to_csv(index=False),
                              'ILLIQUID': prices(amount=10).to_csv(index=False)}))
    assert list(snap['stocks']) == ['NABIL']
    assert len(snap['history']['NABIL']) == 69
    assert snap['date'] == '2025-03-11'
    assert snap['stocks']['NABIL']['as_of'] == '2025-03-11'
    assert snap['history']['NABIL'][-1]['d'] == '2025-03-11'


def test_no_valid_data_does_not_replace_snapshot():
    with pytest.raises(ValueError):
        main.load(archive({'BAD': 'close\n0'}))
    assert main.market()['stocks'] == []


def test_load_limits_archive_size(monkeypatch):
    blob = archive({'NABIL': prices().to_csv(index=False)})
    monkeypatch.setattr(main, 'MAX_ARCHIVE_BYTES', len(blob) - 1)
    with pytest.raises(ValueError, match='size limit'):
        main.load(blob)


def test_sync_stops_stream_when_download_limit_is_exceeded(monkeypatch):
    class Response:
        headers = {}
        def __enter__(self): return self
        def __exit__(self, *args): pass
        def raise_for_status(self): pass
        def iter_bytes(self):
            yield b'1234'
            yield b'5678'
    monkeypatch.setattr(main, 'MAX_ARCHIVE_BYTES', 5)
    monkeypatch.setattr(main.httpx, 'stream', lambda *a, **kw: Response())
    result = TestClient(main.app).post('/api/sync', headers={'X-API-Token': 'test-token'})
    assert result.status_code == 502
    assert main.SNAPSHOT['stocks'] == {}


def test_stale_symbols_are_filtered_at_five_calendar_days():
    latest = prices(start='2025-01-01', count=70)
    five_days_old = latest.iloc[:-5].copy()
    six_days_old = latest.iloc[:-6].copy()
    snap = main.load(archive({
        'LATEST': latest.to_csv(index=False),
        'FIVEOLD': five_days_old.to_csv(index=False),
        'SIXOLD': six_days_old.to_csv(index=False),
    }))
    assert 'FIVEOLD' in snap['stocks']
    assert 'SIXOLD' not in snap['stocks']


def test_analysis_requires_minimum_rows():
    with pytest.raises(ValueError, match="at least 60"):
        main.analyse(prices(count=30))


def test_authorize_rejects_non_ascii_token_with_401():
    # Raw HTTP clients can send Latin-1 header bytes; compare_digest must not
    # raise TypeError (which would surface as a 500) on them.
    scope = {
        "type": "http", "method": "POST", "path": "/api/sync",
        "headers": [(b"x-api-token", "tökén".encode("latin-1")), (b"host", b"testserver")],
        "query_string": b"",
    }
    with pytest.raises(main.HTTPException) as exc:
        main.authorize(Request(scope), "sync")
    assert exc.value.status_code == 401


def test_analysis_handles_flat_prices():
    df = prices()
    df['close'] = 100
    df['high'] = 101
    df['low'] = 99
    info, history = main.analyse(df)
    assert info['rsi'] == 50
    assert info['signal'] == 'HOLD'
    assert len(history) == len(df)


def test_sync_auth_origin_and_failure(monkeypatch, tmp_path):
    client = TestClient(main.app)
    assert client.post('/api/sync').status_code == 401
    headers = {'X-API-Token': 'test-token'}
    assert client.post('/api/sync', headers={**headers, 'Origin': 'https://evil.example'}).status_code == 403
    class Response:
        headers = {}
        def __init__(self, content): self.content = content
        def __enter__(self): return self
        def __exit__(self, *args): pass
        def raise_for_status(self): pass
        def iter_bytes(self): yield self.content
    content = archive({'NABIL': prices().to_csv(index=False)})
    monkeypatch.setattr(main.httpx, 'stream', lambda *a, **kw: Response(content))
    monkeypatch.setattr(main, 'BASE', tmp_path)
    monkeypatch.setattr(main, 'CACHE', tmp_path / 'nepse.zip')
    assert client.post('/api/sync', headers=headers).json()['count'] == 1
    assert client.get('/api/stock/nabil').json()['symbol'] == 'NABIL'
    previous = main.SNAPSHOT
    monkeypatch.setattr(main.httpx, 'stream', lambda *a, **kw: (_ for _ in ()).throw(RuntimeError('secret')))
    failure = client.post('/api/sync', headers=headers)
    assert failure.status_code == 502 and 'secret' not in failure.text
    assert main.SNAPSHOT is previous
    assert client.post('/api/sync', headers=headers).status_code == 429


def test_snapshot_read_is_consistent(monkeypatch):
    snapshots = [main.load(archive({name: prices().to_csv(index=False)})) for name in ('NABIL', 'EBL')]
    def write():
        for i in range(10000):
            main.SNAPSHOT = snapshots[i % 2]
    def read():
        for _ in range(10000):
            symbol = main.market()['stocks'][0]['symbol']
            try:
                result = main.stock(symbol)
                assert result['history']
            except main.HTTPException as exc:
                assert exc.status_code == 404  # snapshot changed between separate requests
    monkeypatch.setattr(main, 'SNAPSHOT', snapshots[0])
    with ThreadPoolExecutor(max_workers=3) as pool:
        futures = [pool.submit(write), pool.submit(read), pool.submit(read)]
        for f in futures: f.result()


def test_ai_market_brief_uses_public_aggregate_market_data(monkeypatch):
    monkeypatch.setattr(main, 'SNAPSHOT', {
        'date': '2025-03-11', 'history': {}, 'ohlcv': {},
        'stocks': {
            'NABIL': {'symbol': 'NABIL', 'sector': 'Commercial Banks', 'change': 3.5, 'signal': 'BUY'},
            'EBL': {'symbol': 'EBL', 'sector': 'Commercial Banks', 'change': -1.0, 'signal': 'HOLD'},
            'SHIVM': {'symbol': 'SHIVM', 'sector': 'Manufacturing', 'change': 0.0, 'signal': 'SELL'},
        },
    })
    monkeypatch.setenv('ANTHROPIC_API_KEY', 'secret')
    sent = {}
    class Response:
        def raise_for_status(self): pass
        def json(self): return {'content': [{'text': 'Breadth was positive.'}]}
    def post(url, **kwargs):
        sent.update(kwargs)
        return Response()
    monkeypatch.setattr(main.httpx, 'post', post)
    client = TestClient(main.app)
    headers = {'X-API-Token': 'test-token'}
    assert client.post('/api/ai/market', headers=headers).json() == {
        'text': 'Breadth was positive.', 'date': '2025-03-11'}
    prompt = sent['json']['messages'][0]['content']
    assert 'advancers' in prompt and 'top_gainers' in prompt
    assert "'top_gainers': [{'symbol': 'NABIL', 'change_pct': 3.5}]" in prompt
    assert "'top_losers': [{'symbol': 'EBL', 'change_pct': -1.0}]" in prompt
    assert 'personal' not in prompt.lower()
    assert 'unadjusted' in prompt
    assert client.post('/api/ai/market?lang=fr', headers=headers).status_code == 422
    assert client.post('/api/ai/market', headers={}).status_code == 401


def test_ai_market_brief_requires_data_and_ai_key(monkeypatch):
    client = TestClient(main.app)
    headers = {'X-API-Token': 'test-token'}
    assert client.post('/api/ai/market', headers=headers).status_code == 503
    monkeypatch.setattr(main, 'SNAPSHOT', {'date': '2025-03-11', 'stocks': {'NABIL': {
        'symbol': 'NABIL', 'sector': 'Commercial Banks', 'change': 1, 'signal': 'BUY'}}})
    monkeypatch.delenv('ANTHROPIC_API_KEY', raising=False)
    assert client.post('/api/ai/market', headers=headers).status_code == 503


def test_ai_requires_token_and_hides_upstream_errors(monkeypatch):
    monkeypatch.setattr(main, 'SNAPSHOT', main.load(archive({'NABIL': prices().to_csv(index=False)})))
    monkeypatch.setenv('ANTHROPIC_API_KEY', 'secret')
    monkeypatch.setattr(main.httpx, 'post', lambda *a, **k: (_ for _ in ()).throw(RuntimeError('secret')))
    client = TestClient(main.app)
    assert client.get('/api/ai/NABIL').status_code == 405
    assert client.post('/api/ai/NABIL').status_code == 401
    r = client.post('/api/ai/NABIL', headers={'X-API-Token': 'test-token'})
    assert r.status_code == 502 and 'secret' not in r.text


def test_data_source_routes_map_upstream_errors(monkeypatch):
    client = TestClient(main.app)

    monkeypatch.setattr(main, 'get_public_snapshot', lambda force_refresh=False: {'data': {'index': []}, 'cached': False})
    assert client.get('/api/nepse/public-market').status_code == 200

    monkeypatch.setattr(main, 'get_latest_sources', lambda force_refresh=False: {'sources': [], 'available': 0})
    assert client.get('/api/market/community-latest').status_code == 200

    seen = {}
    monkeypatch.setattr(main, 'get_archive',
                        lambda date, force_refresh=False: seen.update(date=date, force=force_refresh) or {'count': 3})
    response = client.get('/api/sharesansar/archive', params={'date': '2025-01-01', 'refresh': 'true'})
    assert response.status_code == 200
    assert seen == {'date': '2025-01-01', 'force': True}
    assert client.get('/api/sharesansar/archive').status_code == 422  # missing date

    def raiser(error):
        def _raise(*args, **kwargs):
            raise error
        return _raise

    for error, status in [(ValueError('bad date'), 422), (FileNotFoundError('missing'), 404),
                          (RuntimeError('upstream down'), 502)]:
        monkeypatch.setattr(main, 'get_archive', raiser(error))
        assert client.get('/api/sharesansar/archive', params={'date': '2025-01-01'}).status_code == status
    for getter in ('get_public_snapshot', 'get_latest_sources'):
        monkeypatch.setattr(main, getter, raiser(RuntimeError('upstream down')))
    assert client.get('/api/nepse/public-market').status_code == 502
    assert client.get('/api/market/community-latest').status_code == 502


def test_chart_pages_and_ohlcv_route(monkeypatch):
    client = TestClient(main.app)
    assert client.get('/charts').status_code == 200
    assert client.get('/charts.html').status_code == 200
    assert client.get('/technical-analysis').status_code == 200
    assert client.get('/api/ohlcv/unknown').status_code == 404
    monkeypatch.setattr(main, 'SNAPSHOT', {
        'date': '2025-03-11', 'history': {},
        'stocks': {'NABIL': {'symbol': 'NABIL', 'sector': 'Commercial Banks'}},
        'ohlcv': {'NABIL': [{'time': '2025-03-11', 'close': 500}]},
    })
    response = client.get('/api/ohlcv/nabil')
    assert response.status_code == 200
    assert response.json() == {'symbol': 'NABIL', 'sector': 'Commercial Banks',
                               'bars': [{'time': '2025-03-11', 'close': 500}]}
    # An ohlcv entry without a matching stock must 404, not crash with a 500.
    monkeypatch.setattr(main, 'SNAPSHOT', {'date': '2025-03-11', 'stocks': {}, 'history': {},
                                           'ohlcv': {'GHOST': [{'time': '2025-03-11', 'close': 1}]}})
    assert client.get('/api/ohlcv/GHOST').status_code == 404


def test_calendar_assets_served():
    client = TestClient(main.app)
    assert client.get('/').headers['cache-control'] == 'no-cache'
    assert client.get('/price-history.js').headers['cache-control'] == 'no-cache'
    assert client.get('/auto-backup.js').headers['cache-control'] == 'no-cache'
    assert 'calendarBSToAD' in client.get('/calendar.js').text
    assert 'BS_CAL_Y1=2199' in client.get('/bs-calendar-data.js').text
    assert 'importCSV' in client.get('/portfolio-tools.js').text
    assert 'makeSnapshot' in client.get('/auto-backup.js').text
    assert 'priceHistory' in client.get('/price-history.js').text
    assert 'excelBackup' in client.get('/excel-backup.js').text
    assert client.get('/exceljs.min.js').status_code == 200
