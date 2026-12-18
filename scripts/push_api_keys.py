"""(1회) .env 에 있는 Open API 키를 설정 > API 설정(DB Vault)으로 옮긴다.

    .venv/bin/python scripts/push_api_keys.py          # 무엇을 옮길지 보기만 (값은 끝 4자리만)
    .venv/bin/python scripts/push_api_keys.py --apply  # 실제 저장

이미 DB 에 값이 있으면 건너뛴다 (--force 로 덮어쓰기). 마이그레이션 020 실행 후 사용.
"""
from __future__ import annotations

import argparse
import os

from apikeys import ENV_ALIASES, _db_values, set_in_db


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--apply", action="store_true")
    ap.add_argument("--force", action="store_true")
    a = ap.parse_args()
    db = _db_values()
    for name, envs in ENV_ALIASES.items():
        env = next((e for e in envs if os.environ.get(e)), None)
        if not env:
            print(f"  {name:16s} .env 에 없음")
            continue
        val = os.environ[env].strip().strip('"')
        if db.get(name) and not a.force:
            print(f"  {name:16s} DB 에 이미 있음 → 건너뜀")
            continue
        print(f"  {name:16s} ← .env {env} ({len(val)}자){'' if a.apply else '  [보기만]'}")
        if a.apply:
            set_in_db(name, val)
    if not a.apply:
        print("저장하려면 --apply 를 붙여 실행하세요.")


if __name__ == "__main__":
    main()
