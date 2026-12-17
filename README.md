# NEPSE Sathi
    pip install -r requirements.txt
    uvicorn main:app --host 0.0.0.0 --port 8000
Open http://localhost:8000 and press "Sync prices". On a phone on the same Wi-Fi, use http://<PC-IP>:8000.

AI commentary (optional): set ANTHROPIC_API_KEY before starting (paid API).
Signals are technical only. Prices are not adjusted for bonus/right shares. Not investment advice.
The app has no login, so do not expose it to the public internet (each AI request costs money).
