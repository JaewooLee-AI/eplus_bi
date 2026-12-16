"""Supabase Auth 사용자에게 역할(profiles) 지정.

※ 마이그레이션 006 이후: 사용자 명부(app_users)에 등록한다 (웹 '사용자 관리' 화면과 동일).
  등록된 이메일은 인증번호 로그인 시 계정이 자동 생성·연결된다. 평소에는 웹 화면을 사용할 것.

    python3 scripts/set_role.py <email> owner "대표이사"
    python3 scripts/set_role.py <email> store_manager "평내 점장" PN
    python3 scripts/set_role.py --list
역할: owner | finance | consultant | store_manager | marketing | md
"""
import json
import sys
import urllib.request
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from rest import KEY, URL, call  # noqa: E402

ROLES = {"owner", "finance", "consultant", "store_manager", "marketing", "md"}


def auth_users() -> list[dict]:
    h = {"apikey": KEY}
    if KEY.startswith("eyJ"):
        h["Authorization"] = f"Bearer {KEY}"
    req = urllib.request.Request(f"{URL}/auth/v1/admin/users?per_page=200", headers=h)
    with urllib.request.urlopen(req, timeout=30) as r:
        return json.load(r)["users"]


def main():
    if len(sys.argv) >= 2 and sys.argv[1] == "--list":
        profiles = {p["id"]: p for p in call("GET", "profiles?select=*")}
        for u in auth_users():
            p = profiles.get(u["id"])
            print(f"  {u['email']:35s} {p['role'] if p else '(역할 없음)':14s} {p.get('store_code') or '' if p else ''}")
        return
    if len(sys.argv) < 4 or sys.argv[2] not in ROLES:
        sys.exit(__doc__)
    email, role, name = sys.argv[1], sys.argv[2], sys.argv[3]
    store = sys.argv[4] if len(sys.argv) > 4 else None
    if role == "store_manager" and not store:
        sys.exit("점장(store_manager)은 지점 코드(PN/HP/TG)가 필요합니다.")
    row = {"email": email.strip().lower(), "display_name": name, "role": role, "store_code": store, "active": True}
    h = "app_users?on_conflict=email"
    req_body = [row]
    # upsert
    import urllib.request as ur
    hdr = {"apikey": KEY, "Content-Type": "application/json", "Prefer": "resolution=merge-duplicates,return=minimal"}
    if KEY.startswith("eyJ"):
        hdr["Authorization"] = f"Bearer {KEY}"
    ur.urlopen(ur.Request(f"{URL}/rest/v1/{h}", data=json.dumps(req_body).encode(), headers=hdr, method="POST"), timeout=30)
    print(f"완료: {email} → {role} ({name}{', ' + store if store else ''})")


if __name__ == "__main__":
    main()
