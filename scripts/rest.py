"""Supabase REST 헬퍼 (service_role). 검증·운영 스크립트 공용."""
import json, os, sys, urllib.error, urllib.request
from pathlib import Path
from dotenv import load_dotenv
load_dotenv(Path(__file__).resolve().parent.parent / ".env")
URL = os.environ["SUPABASE_URL"].rstrip("/")
KEY = os.environ.get("SUPABASE_SERVICE_ROLE_KEY") or os.environ["SUPABASE_service_role"]

def call(method, path, body=None, timeout=180):
    h = {"apikey": KEY, "Content-Type": "application/json"}
    if KEY.startswith("eyJ"):
        h["Authorization"] = f"Bearer {KEY}"
    data = json.dumps(body).encode() if body is not None else None
    r = urllib.request.Request(f"{URL}/rest/v1/{path}", data=data, method=method, headers=h)
    try:
        with urllib.request.urlopen(r, timeout=timeout) as resp:
            raw = resp.read()
            return json.loads(raw) if raw else None
    except urllib.error.HTTPError as e:
        raise SystemExit(f"[{method} {path[:60]}] HTTP {e.code}: {e.read().decode(errors='replace')[:400]}")

def get_all(path, page=1000):
    out, off = [], 0
    sep = "&" if "?" in path else "?"
    while True:
        rows = call("GET", f"{path}{sep}limit={page}&offset={off}")
        out += rows
        if len(rows) < page:
            return out
        off += page
