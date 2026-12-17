import io
import zipfile
from concurrent.futures import ThreadPoolExecutor

import pandas as pd
import pytest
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


def test_no_valid_data_does_not_replace_snapshot():
    with pytest.raises(ValueError):
        main.load(archive({'BAD': 'close\n0'}))
    assert main.market()['stocks'] == []


def test_sync_auth_origin_and_failure(monkeypatch, tmp_path):
    client = TestClient(main.app)
    assert client.post('/api/sync').status_code == 401
    headers = {'X-API-Token': 'test-token'}
    assert client.post('/api/sync', headers={**headers, 'Origin': 'https://evil.example'}).status_code == 403
    class Response:
        content = archive({'NABIL': prices().to_csv(index=False)})
        def raise_for_status(self): pass
    monkeypatch.setattr(main.httpx, 'get', lambda *a, **kw: Response())
    monkeypatch.setattr(main, 'BASE', tmp_path)
    monkeypatch.setattr(main, 'CACHE', tmp_path / 'nepse.zip')
    assert client.post('/api/sync', headers=headers).json()['count'] == 1
    assert client.get('/api/stock/nabil').json()['symbol'] == 'NABIL'
    previous = main.SNAPSHOT
    monkeypatch.setattr(main.httpx, 'get', lambda *a, **kw: (_ for _ in ()).throw(RuntimeError('secret')))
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


def test_ai_requires_token_and_hides_upstream_errors(monkeypatch):
    monkeypatch.setattr(main, 'SNAPSHOT', main.load(archive({'NABIL': prices().to_csv(index=False)})))
    monkeypatch.setenv('ANTHROPIC_API_KEY', 'secret')
    monkeypatch.setattr(main.httpx, 'post', lambda *a, **k: (_ for _ in ()).throw(RuntimeError('secret')))
    client = TestClient(main.app)
    assert client.get('/api/ai/NABIL').status_code == 405
    assert client.post('/api/ai/NABIL').status_code == 401
    r = client.post('/api/ai/NABIL', headers={'X-API-Token': 'test-token'})
    assert r.status_code == 502 and 'secret' not in r.text


def test_calendar_assets_served():
    client = TestClient(main.app)
    assert client.get('/').headers['cache-control'] == 'no-cache'
    assert 'calendarBSToAD' in client.get('/calendar.js').text
    assert 'BS_CAL_Y1=2199' in client.get('/bs-calendar-data.js').text
    assert 'importCSV' in client.get('/portfolio-tools.js').text
    assert 'makeSnapshot' in client.get('/auto-backup.js').text
    assert 'priceHistory' in client.get('/price-history.js').text
    assert 'excelBackup' in client.get('/excel-backup.js').text
    assert client.get('/exceljs.min.js').status_code == 200
