"""Open API 키 읽기 — 설정 > API 설정(DB Vault)을 먼저, 없으면 .env 를 쓴다.

    from apikeys import api_key
    key = api_key("DATA_GO_KR_KEY")

DB 조회는 service_role 키로 public.get_api_settings_all() 을 부른다 (마이그레이션 020).
마이그레이션 전이거나 DB 에 값이 없으면 .env 의 예전 이름(ASOS_API_KEY, SERVICE_ID 등)을 쓴다.
"""
from __future__ import annotations

import json
import os
import urllib.error
import urllib.request
from functools import lru_cache
from pathlib import Path

from dotenv import load_dotenv

load_dotenv(Path(__file__).resolve().parent.parent / ".env")

# 설정 이름 → .env 에서 찾을 이름 (앞에 있을수록 우선)
ENV_ALIASES: dict[str, list[str]] = {
    "DATA_GO_KR_KEY": ["DATA_GO_KR_KEY", "ASOS_API_KEY"],
    "SGIS_SERVICE_ID": ["SGIS_SERVICE_ID", "SERVICE_ID"],
    "SGIS_SECRET_KEY": ["SGIS_SECRET_KEY", "SECRET_KEY"],
    "KAMIS_CERT_KEY": ["KAMIS_CERT_KEY"],
    "KAMIS_CERT_ID": ["KAMIS_CERT_ID"],
    "GEMINI_API_KEY": ["GEMINI_API_KEY"],
    "GEMINI_MODEL": ["GEMINI_MODEL"],
}


def _supabase() -> tuple[str, str] | None:
    url = (os.environ.get("SUPABASE_URL") or "").rstrip("/")
    key = os.environ.get("SUPABASE_SERVICE_ROLE_KEY") or os.environ.get("SUPABASE_service_role") or ""
    return (url, key) if url and key else None


def _headers(key: str) -> dict[str, str]:
    h = {"apikey": key, "Content-Type": "application/json"}
    if key.startswith("eyJ"):
        h["Authorization"] = f"Bearer {key}"
    return h


@lru_cache(maxsize=1)
def _db_values() -> dict[str, str]:
    sb = _supabase()
    if not sb:
        return {}
    url, key = sb
    req = urllib.request.Request(f"{url}/rest/v1/rpc/get_api_settings_all", data=b"{}", method="POST", headers=_headers(key))
    try:
        with urllib.request.urlopen(req, timeout=30) as r:
            rows = json.loads(r.read() or b"[]")
    except (urllib.error.URLError, TimeoutError, json.JSONDecodeError):
        return {}  # 마이그레이션 020 전이거나 연결 실패 → .env 사용
    return {r["name"]: r["value"] for r in rows if r.get("value")}


def api_key(name: str) -> str:
    v = _db_values().get(name)
    if v:
        return v.strip()
    for env in ENV_ALIASES.get(name, [name]):
        if os.environ.get(env):
            return os.environ[env].strip().strip('"')
    return ""


def source_of(name: str) -> str:
    """'DB' / '.env' / '없음' — 실행 로그용 (값은 출력하지 않음)."""
    if _db_values().get(name):
        return "DB"
    return ".env" if any(os.environ.get(e) for e in ENV_ALIASES.get(name, [name])) else "없음"


def set_in_db(name: str, value: str) -> None:
    sb = _supabase()
    if not sb:
        raise SystemExit("SUPABASE_URL / service_role 키가 .env 에 필요합니다.")
    url, key = sb
    body = json.dumps({"p_name": name, "p_value": value}).encode()
    req = urllib.request.Request(f"{url}/rest/v1/rpc/set_api_setting", data=body, method="POST", headers=_headers(key))
    try:
        urllib.request.urlopen(req, timeout=30).read()
    except urllib.error.HTTPError as e:
        raise SystemExit(f"{name} 저장 실패: HTTP {e.code} {e.read().decode(errors='replace')[:200]}") from None
    _db_values.cache_clear()
