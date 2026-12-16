"""Supabase ETL 실행 (내부이체 매칭 + 규칙 분류) 및 경보 요약 출력.

    python3 scripts/run_etl.py           # 미분류 건만 처리
    python3 scripts/run_etl.py --reset   # 규칙·자동 분류를 지우고 다시 분류 (수동 분류는 보존)
"""
import argparse
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from rest import call, get_all  # noqa: E402

ap = argparse.ArgumentParser()
ap.add_argument("--reset", action="store_true")
res = call("POST", "rpc/run_etl", {"p_reset": ap.parse_args().reset})
print("ETL:", res)
for a in get_all("v_alerts?select=severity,store_code,event_date,title&order=event_date"):
    print(f"  [{a['severity']:6s}] {a['event_date']} {a['store_code'] or '-':2s} {a['title']}")
