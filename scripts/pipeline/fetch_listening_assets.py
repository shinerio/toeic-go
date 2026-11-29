"""
Download verified external open-source TOEIC Listening assets into `assets/listening_ext/`
for offline archiving and pipeline ingestion.

Currently fetches:
  1. ETS 2026 Test 2 Listening (from cached `lms_2026/test2.json`):
     - 54 per-question / per-passage MP3 files
     - 11 Part 1 photos & Part 3/4 graphic images
     - Clean manifest JSON saved to `assets/listening_ext/ets2026/test2.json`

Usage:
    uv run --cache-dir .uv-cache python scripts/pipeline/fetch_listening_assets.py
"""

from __future__ import annotations

import concurrent.futures
import json
import re
import shutil
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
LMS_TEST2 = ROOT / "scripts" / "pipeline" / "cache" / "ext_banks" / "lms_2026" / "test2.json"
OUT_ETS = ROOT / "assets" / "listening_ext" / "ets2026"
OUT_AUDIO = OUT_ETS / "audio"
OUT_IMAGES = OUT_ETS / "images"

HEADERS = {
    "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/126.0 Safari/537.36"
}


def download_file(url: str, dest: Path) -> tuple[str, bool, str]:
    if dest.exists() and dest.stat().st_size > 512:
        return (dest.name, True, "cached")
    dest.parent.mkdir(parents=True, exist_ok=True)
    req = urllib.request.Request(url, headers=HEADERS)
    try:
        with urllib.request.urlopen(req, timeout=25) as resp:
            data = resp.read()
            if len(data) < 256:
                return (dest.name, False, f"too small ({len(data)} bytes)")
            dest.write_bytes(data)
            return (dest.name, True, f"{len(data) // 1024} KB")
    except Exception as exc:
        return (dest.name, False, str(exc))


def fetch_ets2026_test2() -> None:
    if not LMS_TEST2.exists():
        print(f"[SKIP] Missing {LMS_TEST2}")
        return

    OUT_ETS.mkdir(parents=True, exist_ok=True)
    OUT_AUDIO.mkdir(parents=True, exist_ok=True)
    OUT_IMAGES.mkdir(parents=True, exist_ok=True)

    raw_items = json.loads(LMS_TEST2.read_text(encoding="utf-8"))
    listening_items = [
        it for it in raw_items
        if str(it.get("part") or "") in ("Part 1", "Part 2", "Part 3", "Part 4")
    ]
    print(f"Found {len(listening_items)} ETS 2026 Test 2 listening items")

    tasks: dict[Path, str] = {}
    for it in listening_items:
        au = str(it.get("audio_url") or "").strip()
        if au.startswith("http"):
            fname = Path(au.split("?")[0]).name
            tasks[OUT_AUDIO / fname] = au
        blob = str(it.get("content_text") or "") + "\n" + str(it.get("content_html") or "")
        for img_url in re.findall(r'https?://[^\s"\'<>]+\.(?:png|jpg|jpeg|webp)', blob, re.I):
            fname = Path(img_url.split("?")[0]).name
            tasks[OUT_IMAGES / fname] = img_url

    print(f"Downloading {len(tasks)} media files to {OUT_ETS} ...")
    ok_cnt = 0
    fail_list: list[tuple[str, str]] = []
    with concurrent.futures.ThreadPoolExecutor(max_workers=8) as ex:
        futs = [ex.submit(download_file, url, dest) for dest, url in sorted(tasks.items())]
        for f in concurrent.futures.as_completed(futs):
            name, ok, msg = f.result()
            if ok:
                ok_cnt += 1
            else:
                fail_list.append((name, msg))

    shutil.copy2(LMS_TEST2, OUT_ETS / "test2.json")
    print(f"Done: {ok_cnt}/{len(tasks)} succeeded, {len(fail_list)} failed.")
    if fail_list:
        for n, m in fail_list[:10]:
            print(f"  [FAIL] {n}: {m}")


if __name__ == "__main__":
    fetch_ets2026_test2()
