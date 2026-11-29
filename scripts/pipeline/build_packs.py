"""
Build TWO clean, maximally-slim, physically-isolated resource packs:
  1. `release/.pack_reading/resources/`  (Reading-only: Part 5/6/7, WebP images, 23 reading guides, 0 audio)
  2. `release/.pack_full/resources/`     (Listening + Reading: Part 1-7, Opus audio, WebP images, 24 guides)

Also syncs `release/.pack_full/resources/` back to workspace `resources/` for dev testing.
All PNG/JPG scans and photos are converted to crisp WebP (cached in `scripts/pipeline/cache/webp_images/`).

Usage:
    uv run --cache-dir .uv-cache --python .pipeline-venv python scripts/pipeline/build_packs.py
"""

from __future__ import annotations

import concurrent.futures
import json
import re
import shutil
import sqlite3
from pathlib import Path

from PIL import Image

ROOT = Path(__file__).resolve().parents[2]
MASTER_DB = ROOT / "resources" / "bank.db"
SRC_GUIDES_DIR = ROOT / "resources" / "guides"
SRC_TOEIC3_IMAGES = ROOT / "assets" / "toeic3" / "TOEIC_精读解析包" / "images"
SRC_ETS_IMAGES = ROOT / "assets" / "listening_ext" / "ets2026" / "images"
SRC_TOEIC2_PHOTOS = ROOT / "assets" / "toeic2" / "web" / "public" / "photos" / "part1"
MANIFEST_PATH = ROOT / "scripts" / "pipeline" / "cache" / "audio_manifest.json"
WEBP_CACHE = ROOT / "scripts" / "pipeline" / "cache" / "webp_images"

PACK_READING = ROOT / "release" / ".pack_reading" / "resources"
PACK_FULL = ROOT / "release" / ".pack_full" / "resources"

LISTENING_ONLY_GUIDES = {"g05_听力会话场景与图表专题总结.md"}


def ensure_webp(src: Path, out_name: str, quality: int = 78, max_width: int = 1280) -> Path:
    WEBP_CACHE.mkdir(parents=True, exist_ok=True)
    dst = WEBP_CACHE / out_name
    if dst.exists() and dst.stat().st_mtime >= src.stat().st_mtime and dst.stat().st_size > 256:
        return dst
    with Image.open(src) as im:
        if im.width > max_width:
            ratio = max_width / im.width
            im = im.resize((max_width, int(im.height * ratio)), Image.Resampling.LANCZOS)
        if im.mode not in ("RGB", "L"):
            im = im.convert("RGB")
        im.save(dst, format="WEBP", quality=quality, method=6)
    return dst


def resolve_image_source_map() -> dict[str, Path]:
    """Map target .webp filename -> original source image path."""
    mapping: dict[str, Path] = {}
    if SRC_TOEIC3_IMAGES.exists():
        for p in SRC_TOEIC3_IMAGES.iterdir():
            if p.is_file() and p.suffix.lower() in (".png", ".jpg", ".jpeg", ".webp"):
                mapping[f"{p.stem}.webp"] = p
                mapping[p.name] = p
    if SRC_ETS_IMAGES.exists():
        for p in SRC_ETS_IMAGES.iterdir():
            if p.is_file() and p.suffix.lower() in (".png", ".jpg", ".jpeg", ".webp"):
                safe = re.sub(r"[^A-Za-z0-9_\-]", "_", p.stem)
                mapping[f"ets26_{safe}.webp"] = p
    if SRC_TOEIC2_PHOTOS.exists():
        for p in sorted(SRC_TOEIC2_PHOTOS.glob("toeic_part1_*.jpg")):
            m = re.search(r"(\d+)$", p.stem)
            if m:
                idx = int(m.group(1))
                mapping[f"t2_p1_{idx:03d}.webp"] = p
    return mapping


def collect_referenced_assets(db_path: Path, guides_dir: Path, include_listening: bool) -> tuple[set[str], set[str], list[dict]]:
    conn = sqlite3.connect(db_path)
    cur = conn.cursor()

    # 1. Referenced page numbers (read_page_N.webp)
    needed_imgs: set[str] = set()
    for (sp,) in cur.execute("SELECT source_pages_json FROM questions"):
        for n in json.loads(sp or "[]"):
            needed_imgs.add(f"read_page_{n}.webp")
    for (sp,) in cur.execute("SELECT source_pages_json FROM passages"):
        for n in json.loads(sp or "[]"):
            needed_imgs.add(f"read_page_{n}.webp")

    # 2. Referenced explicit image_files_json
    for table in ("questions", "passages"):
        cols = {r[1] for r in cur.execute(f"PRAGMA table_info({table})")}
        if "image_files_json" in cols:
            for (im_s,) in cur.execute(f"SELECT image_files_json FROM {table}"):
                for fname in json.loads(im_s or "[]"):
                    needed_imgs.add(fname)

    # 3. Referenced audio files
    needed_audio: set[str] = set()
    if include_listening:
        for (fname,) in cur.execute(
            "SELECT DISTINCT a.file_name FROM audio_files a INNER JOIN questions q ON q.audio_id = a.id"
        ):
            needed_audio.add(fname)
    conn.close()

    # 4. Guides & guide-referenced images
    manifest_file = guides_dir / "manifest.json"
    raw_guides: list[dict] = json.loads(manifest_file.read_text(encoding="utf-8")) if manifest_file.exists() else []
    filtered_guides = [
        g for g in raw_guides
        if include_listening or g.get("file") not in LISTENING_ONLY_GUIDES
    ]
    for g in filtered_guides:
        gp = guides_dir / g["file"]
        if gp.exists():
            txt = gp.read_text(encoding="utf-8")
            for m in re.findall(r"images/([A-Za-z0-9_.\-]+)", txt):
                # Store guide images as WebP as well (toeicres transparently falls back .png -> .webp!)
                needed_imgs.add(f"{Path(m).stem}.webp")

    return needed_imgs, needed_audio, filtered_guides


def prepare_reading_db(src_db: Path, dst_db: Path) -> None:
    dst_db.parent.mkdir(parents=True, exist_ok=True)
    shutil.copy2(src_db, dst_db)
    conn = sqlite3.connect(dst_db)
    conn.execute("PRAGMA foreign_keys = OFF")
    conn.execute("DELETE FROM questions WHERE part IN (1, 2, 3, 4)")
    conn.execute("DELETE FROM passages WHERE part IN (1, 2, 3, 4)")
    conn.execute("DELETE FROM audio_files")
    conn.execute("INSERT OR REPLACE INTO meta(key, value) VALUES ('edition', 'reading')")
    q_cnt = conn.execute("SELECT COUNT(*) FROM questions").fetchone()[0]
    conn.execute("INSERT OR REPLACE INTO meta(key, value) VALUES ('question_count', ?)", (str(q_cnt),))
    conn.commit()
    conn.execute("VACUUM")
    conn.close()


def prepare_full_db(src_db: Path, dst_db: Path) -> None:
    dst_db.parent.mkdir(parents=True, exist_ok=True)
    shutil.copy2(src_db, dst_db)
    conn = sqlite3.connect(dst_db)
    conn.execute("INSERT OR REPLACE INTO meta(key, value) VALUES ('edition', 'full')")
    q_cnt = conn.execute("SELECT COUNT(*) FROM questions").fetchone()[0]
    conn.execute("INSERT OR REPLACE INTO meta(key, value) VALUES ('question_count', ?)", (str(q_cnt),))
    conn.commit()
    conn.execute("VACUUM")
    conn.close()


def assemble_pack(
    target_dir: Path,
    include_listening: bool,
    img_src_map: dict[str, Path],
    audio_src_map: dict[str, Path],
) -> None:
    if target_dir.exists():
        shutil.rmtree(target_dir)
    target_dir.mkdir(parents=True, exist_ok=True)

    dst_db = target_dir / "bank.db"
    if include_listening:
        prepare_full_db(MASTER_DB, dst_db)
    else:
        prepare_reading_db(MASTER_DB, dst_db)

    needed_imgs, needed_audio, filtered_guides = collect_referenced_assets(
        dst_db, SRC_GUIDES_DIR, include_listening
    )

    # Convert & copy ONLY referenced images (in parallel)
    dst_images = target_dir / "images"
    dst_images.mkdir(parents=True, exist_ok=True)
    missing_imgs: list[str] = []

    jobs: list[tuple[Path, str, int, int]] = []
    for img_name in sorted(needed_imgs):
        src = img_src_map.get(img_name)
        if not src:
            missing_imgs.append(img_name)
            continue
        # Photos (Part 1 / ETS) keep slightly higher quality & width; B&W scans compress super tight
        is_photo = img_name.startswith(("ets26_", "t2_p1_", "listen_page_"))
        q = 80 if is_photo else 72
        mw = 1200 if is_photo else 1150
        jobs.append((src, img_name, q, mw))

    if missing_imgs:
        raise RuntimeError(f"Missing source images for pack ({target_dir}): {missing_imgs[:10]}")

    def _conv(j: tuple[Path, str, int, int]) -> Path:
        src, out_name, q, mw = j
        cached = ensure_webp(src, out_name, quality=q, max_width=mw)
        dst = dst_images / out_name
        shutil.copy2(cached, dst)
        return dst

    with concurrent.futures.ThreadPoolExecutor(max_workers=8) as ex:
        list(ex.map(_conv, jobs))

    # Copy ONLY filtered guides
    dst_guides = target_dir / "guides"
    dst_guides.mkdir(parents=True, exist_ok=True)
    for g in filtered_guides:
        shutil.copy2(SRC_GUIDES_DIR / g["file"], dst_guides / g["file"])
    (dst_guides / "manifest.json").write_text(
        json.dumps(filtered_guides, ensure_ascii=False, indent=2),
        encoding="utf-8",
    )

    # Copy ONLY referenced audio (full edition only)
    if include_listening:
        dst_audio = target_dir / "audio"
        dst_audio.mkdir(parents=True, exist_ok=True)
        for fname in sorted(needed_audio):
            src = audio_src_map.get(fname)
            if not src or not src.exists():
                raise RuntimeError(f"Missing audio file: {fname}")
            shutil.copy2(src, dst_audio / fname)

    # Summary
    def dir_mb(p: Path) -> float:
        if not p.exists():
            return 0.0
        if p.is_file():
            return p.stat().st_size / 1024 / 1024
        return sum(f.stat().st_size for f in p.rglob("*") if f.is_file()) / 1024 / 1024

    label = "FULL (Listening+Reading)" if include_listening else "READING-ONLY"
    print(
        f"[{label}] {target_dir}\n"
        f"  bank.db: {dir_mb(dst_db):.2f} MB | images: {len(jobs)} files ({dir_mb(dst_images):.2f} MB) | "
        f"guides: {len(filtered_guides)} ({dir_mb(dst_guides):.2f} MB) | "
        f"audio: {len(needed_audio)} files ({dir_mb(target_dir / 'audio'):.2f} MB) | "
        f"TOTAL: {dir_mb(target_dir):.2f} MB",
        flush=True,
    )


def main() -> None:
    if not MASTER_DB.exists():
        raise FileNotFoundError(f"Missing {MASTER_DB}")
    manifest: dict[str, dict] = json.loads(MANIFEST_PATH.read_text(encoding="utf-8"))
    audio_src_map = {rec["file_name"]: ROOT / rec["src_path"] for rec in manifest.values()}
    img_src_map = resolve_image_source_map()

    assemble_pack(PACK_READING, include_listening=False, img_src_map=img_src_map, audio_src_map=audio_src_map)
    assemble_pack(PACK_FULL, include_listening=True, img_src_map=img_src_map, audio_src_map=audio_src_map)

    # Sync full pack into workspace `resources/` for dev mode (keeping guides source intact first!)
    ws_res = ROOT / "resources"
    for sub in ("images", "audio"):
        p = ws_res / sub
        if p.exists():
            shutil.rmtree(p)
        if (PACK_FULL / sub).exists():
            shutil.copytree(PACK_FULL / sub, p)
    shutil.copy2(PACK_FULL / "bank.db", ws_res / "bank.db")
    print("\nSynced full pack to workspace resources/ cleanly.")


if __name__ == "__main__":
    main()
