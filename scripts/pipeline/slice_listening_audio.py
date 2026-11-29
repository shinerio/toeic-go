"""
Align, slice, and compact-encode TOEIC Listening audio into per-unit Opus (.ogg) clips:
  1. Test 01..10 (assets/toeic3/Audio/toeic-listening-test-01..10.mp3):
     - Runs offline Whisper `tiny.en` (cached in scripts/pipeline/cache/audio_align/)
     - Locates all 54 units per test (Q1..Q6, Q7..Q31, Q32-34..Q98-100) using spoken
       markers + ground-truth transcript token matching + monotonic DP
     - Strips all Part 1/2/3/4 Directions and inter-question dead silence
     - Encodes to 24kbps Mono Opus VoIP (.ogg) -> assets/toeic3/Audio_sliced/
  2. ETS 2026 Test 2 (assets/listening_ext/ets2026/audio/*.mp3):
     - Transcodes 54 pre-sliced MP3s to 24kbps Mono Opus (.ogg) -> audio_compact/
  3. Local CC0 Part 1 (assets/toeic2/web/public/audio/part1/*):
     - Stitches letters + A/B/C/D clips with natural 0.55s pauses -> audio_compact/

Outputs unified manifest: scripts/pipeline/cache/audio_manifest.json

Usage:
    uv run --cache-dir .uv-cache --python .pipeline-venv python scripts/pipeline/slice_listening_audio.py
"""

from __future__ import annotations

import concurrent.futures
import json
import os
import re
import subprocess
import time
from pathlib import Path

import imageio_ffmpeg
import numpy as np
from faster_whisper import WhisperModel

ROOT = Path(__file__).resolve().parents[2]
FFMPEG = imageio_ffmpeg.get_ffmpeg_exe()

TOEIC3_AUDIO_DIR = ROOT / "assets" / "toeic3" / "Audio"
TOEIC3_MD = ROOT / "assets" / "toeic3" / "TOEIC_精读解析包" / "01_听力1000题逐题解析索引.md"
TOEIC3_SLICED_DIR = ROOT / "assets" / "toeic3" / "Audio_sliced"

ETS_DIR = ROOT / "assets" / "listening_ext" / "ets2026"
ETS_COMPACT_DIR = ETS_DIR / "audio_compact"

TOEIC2_DIR = ROOT / "assets" / "toeic2"
TOEIC2_COMPACT_DIR = TOEIC2_DIR / "audio_compact"

ALIGN_CACHE_DIR = ROOT / "scripts" / "pipeline" / "cache" / "audio_align"
WHISPER_DIR = ROOT / "scripts" / "pipeline" / "cache" / "whisper_models"
MANIFEST_PATH = ROOT / "scripts" / "pipeline" / "cache" / "audio_manifest.json"

# Canonical 54 listening units per standard TOEIC test
UNITS: list[tuple[str, int, int, int]] = []
for _q in range(1, 7):
    UNITS.append((f"Q{_q:03d}", 1, _q, _q))
for _q in range(7, 32):
    UNITS.append((f"Q{_q:03d}", 2, _q, _q))
for _q in range(32, 71, 3):
    UNITS.append((f"P3_{_q:03d}_{_q+2:03d}", 3, _q, _q + 2))
for _q in range(71, 101, 3):
    UNITS.append((f"P4_{_q:03d}_{_q+2:03d}", 4, _q, _q + 2))

assert len(UNITS) == 54

WORD_TO_NUM = {
    "one": 1, "won": 1, "two": 2, "to": 2, "too": 2, "three": 3, "four": 4, "for": 4,
    "five": 5, "six": 6, "seven": 7, "eight": 8, "ate": 8, "nine": 9, "ten": 10,
    "eleven": 11, "twelve": 12, "thirteen": 13, "fourteen": 14, "fifteen": 15,
    "sixteen": 16, "seventeen": 17, "eighteen": 18, "nineteen": 19, "twenty": 20,
    "thirty": 30, "forty": 40, "fifty": 50, "sixty": 60, "seventy": 70,
    "eighty": 80, "ninety": 90, "hundred": 100,
}

STOPWORDS = {
    "the", "a", "an", "is", "are", "was", "were", "to", "of", "in", "on", "at",
    "for", "and", "or", "it", "be", "that", "this", "with", "you", "i", "we",
    "he", "she", "they", "have", "has", "do", "does", "did", "will", "would",
}


def decode_16k_mono(mp3_path: Path) -> np.ndarray:
    cmd = [
        FFMPEG, "-v", "error", "-i", str(mp3_path),
        "-f", "f32le", "-ac", "1", "-ar", "16000", "pipe:1",
    ]
    raw = subprocess.run(cmd, capture_output=True, check=True).stdout
    return np.frombuffer(raw, dtype=np.float32)


def probe_duration_ms(media_path: Path) -> int:
    # Fast duration read using ffmpeg stderr
    res = subprocess.run(
        [FFMPEG, "-i", str(media_path)],
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="ignore",
    )
    m = re.search(r"Duration:\s*(\d+):(\d+):(\d+)\.(\d+)", res.stderr)
    if not m:
        return 0
    hh, mm, ss, frac = int(m.group(1)), int(m.group(2)), int(m.group(3)), m.group(4)
    ms = int(frac.ljust(3, "0")[:3])
    return ((hh * 3600 + mm * 60 + ss) * 1000) + ms


def load_ground_truth_keywords() -> dict[tuple[int, str], set[str]]:
    """Extract distinctive English content words for each (test_no, unit_key) from the MD."""
    md = TOEIC3_MD.read_text(encoding="utf-8")
    parts = re.split(r"^# TEST (\d+)\s*$", md, flags=re.MULTILINE)
    kw: dict[tuple[int, str], set[str]] = {}
    for i in range(1, len(parts), 2):
        tno = int(parts[i])
        body = parts[i + 1]
        # Part 1 & 2
        q_blocks = re.split(r"^### Q(\d+) \(正确答案：[A-D]\)\s*$", body, flags=re.MULTILINE)
        for j in range(1, len(q_blocks), 2):
            qno = int(q_blocks[j])
            if qno > 31:
                continue
            blk = q_blocks[j + 1].split("## Part 3:")[0]
            # Extract English words from **听力原文与选项：** onwards
            idx = blk.find("**听力原文与选项：**")
            sub = blk[idx:] if idx >= 0 else blk
            sub = sub.split("**其他可能表达：**")[0]
            words = {
                w.lower() for w in re.findall(r"[A-Za-z]{3,}", sub)
                if w.lower() not in STOPWORDS
            }
            kw[(tno, f"Q{qno:03d}")] = words
        # Part 3 & 4
        g_blocks = re.split(r"^### Questions (\d+) - (\d+)\s*$", body, flags=re.MULTILINE)
        for j in range(1, len(g_blocks), 3):
            qs, qe = int(g_blocks[j]), int(g_blocks[j + 1])
            blk = g_blocks[j + 2]
            idx = blk.find("**听力独白/对话原文：**")
            end = blk.find("**中文对照：**")
            sub = blk[idx:end] if (idx >= 0 and end > idx) else blk[:1000]
            words = {
                w.lower() for w in re.findall(r"[A-Za-z]{3,}", sub)
                if w.lower() not in STOPWORDS
            }
            prefix = "P3" if qs < 71 else "P4"
            kw[(tno, f"{prefix}_{qs:03d}_{qe:03d}")] = words
    return kw


def transcribe_test_cached(test_no: int, model: WhisperModel) -> dict:
    ALIGN_CACHE_DIR.mkdir(parents=True, exist_ok=True)
    cache_file = ALIGN_CACHE_DIR / f"test_{test_no:02d}_asr.json"
    if cache_file.exists():
        return json.loads(cache_file.read_text(encoding="utf-8"))

    mp3 = TOEIC3_AUDIO_DIR / f"toeic-listening-test-{test_no:02d}.mp3"
    t0 = time.time()
    audio = decode_16k_mono(mp3)
    duration_sec = round(len(audio) / 16000.0, 3)
    segs_iter, _ = model.transcribe(
        audio,
        language="en",
        vad_filter=True,
        beam_size=1,
        word_timestamps=True,
    )
    segs = []
    for s in segs_iter:
        words = [
            {"s": round(w.start, 3), "e": round(w.end, 3), "w": w.word.strip()}
            for w in (s.words or [])
        ]
        segs.append({
            "s": round(s.start, 3),
            "e": round(s.end, 3),
            "t": s.text.strip(),
            "w": words,
        })
    payload = {"test_no": test_no, "duration_sec": duration_sec, "segments": segs}
    cache_file.write_text(json.dumps(payload, ensure_ascii=False), encoding="utf-8")
    print(f"  [ASR] Test {test_no:02d}: {duration_sec:.1f}s -> {len(segs)} segs in {time.time()-t0:.1f}s", flush=True)
    return payload


def parse_spoken_int(tokens: list[str], idx: int) -> tuple[int | None, int]:
    """Parse an integer starting at tokens[idx] (digits or English number words)."""
    if idx >= len(tokens):
        return None, idx
    tok = re.sub(r"[^a-z0-9\-]", "", tokens[idx].lower())
    if not tok:
        return None, idx
    if tok.isdigit():
        return int(tok), idx + 1
    if "-" in tok:
        parts = tok.split("-")
        if len(parts) == 2 and parts[0] in WORD_TO_NUM and parts[1] in WORD_TO_NUM:
            return WORD_TO_NUM[parts[0]] + WORD_TO_NUM[parts[1]], idx + 1
    if tok in WORD_TO_NUM:
        v = WORD_TO_NUM[tok]
        if v in (20, 30, 40, 50, 60, 70, 80, 90) and idx + 1 < len(tokens):
            nxt = re.sub(r"[^a-z0-9]", "", tokens[idx + 1].lower())
            if nxt in WORD_TO_NUM and 1 <= WORD_TO_NUM[nxt] <= 9:
                return v + WORD_TO_NUM[nxt], idx + 2
        if v == 1 and idx + 1 < len(tokens):
            nxt = re.sub(r"[^a-z0-9]", "", tokens[idx + 1].lower())
            if nxt == "hundred":
                return 100, idx + 2
        return v, idx + 1
    return None, idx


def extract_number_markers(segs: list[dict]) -> list[tuple[int, float, int]]:
    """Find all occurrences of 'Number N' -> (N, start_sec, seg_idx)."""
    hits: list[tuple[int, float, int]] = []
    for si, seg in enumerate(segs):
        words = seg.get("w") or []
        if not words:
            toks = seg["t"].split()
            for ti, tk in enumerate(toks):
                if re.sub(r"[^a-z]", "", tk.lower()) == "number":
                    val, _ = parse_spoken_int(toks, ti + 1)
                    if val is not None and 1 <= val <= 100:
                        hits.append((val, seg["s"], si))
            continue
        toks = [w["w"] for w in words]
        for ti, tk in enumerate(toks):
            clean = re.sub(r"[^a-z]", "", tk.lower())
            if clean == "number":
                val, _ = parse_spoken_int(toks, ti + 1)
                if val is not None and 1 <= val <= 100:
                    hits.append((val, words[ti]["s"], si))
    return hits


def extract_group_markers(segs: list[dict]) -> list[tuple[int, int, float, int]]:
    """Find all occurrences of 'Questions X through/to Y' -> (X, Y, start_sec, seg_idx)."""
    hits: list[tuple[int, int, float, int]] = []
    for si, seg in enumerate(segs):
        words = seg.get("w") or []
        toks = [w["w"] for w in words] if words else seg["t"].split()
        for ti, tk in enumerate(toks):
            clean = re.sub(r"[^a-z]", "", tk.lower())
            if clean in ("questions", "question"):
                v1, nxt = parse_spoken_int(toks, ti + 1)
                if v1 is not None and 30 <= v1 <= 99:
                    # Skip connector ("through", "to", "thru", "-")
                    v2 = None
                    for skip in range(0, 3):
                        if nxt + skip < len(toks):
                            cand, _ = parse_spoken_int(toks, nxt + skip)
                            if cand is not None and cand == v1 + 2:
                                v2 = cand
                                break
                    if v2 is None:
                        v2 = v1 + 2
                    t_sec = words[ti]["s"] if words else seg["s"]
                    hits.append((v1, v2, t_sec, si))
    return hits


def find_section_breaks(segs: list[dict]) -> dict[str, float]:
    """Locate 'Part 2', 'Part 3', 'Part 4', 'end of the listening test' timestamps."""
    breaks: dict[str, float] = {}
    for seg in segs:
        low = seg["t"].lower()
        t = seg["s"]
        if "part_2" not in breaks and t > 180 and re.search(r"\bpart\s+(?:2|two|to)\b", low):
            if "directions" in low or len(low) < 40:
                breaks["part_2"] = t
        if "part_3" not in breaks and t > 600 and re.search(r"\bpart\s+(?:3|three)\b", low):
            if "directions" in low or len(low) < 40:
                breaks["part_3"] = t
        if "part_4" not in breaks and t > 1500 and re.search(r"\bpart\s+(?:4|four|for)\b", low):
            if "directions" in low or len(low) < 40:
                breaks["part_4"] = t
        if "end" not in breaks and t > 2000 and ("end of the listening" in low or "stop" in low and "listening" in low):
            breaks["end"] = t
    return breaks


def window_words(segs: list[dict], t_start: float, t_end: float) -> set[str]:
    out: set[str] = set()
    for seg in segs:
        if seg["e"] < t_start:
            continue
        if seg["s"] > t_end:
            break
        for w in re.findall(r"[A-Za-z]{3,}", seg["t"]):
            wl = w.lower()
            if wl not in STOPWORDS:
                out.add(wl)
    return out


def align_54_units(test_no: int, asr: dict, gt_kw: dict[tuple[int, str], set[str]]) -> list[dict]:
    segs = asr["segments"]
    dur = asr["duration_sec"]
    num_hits = extract_number_markers(segs)
    grp_hits = extract_group_markers(segs)
    breaks = find_section_breaks(segs)

    # Helper: find earliest "Now part 1 will begin" to skip Directions example item
    p1_begin = 60.0
    for seg in segs:
        low = seg["t"].lower()
        if seg["s"] < 200 and ("part 1 will begin" in low or "part one will begin" in low):
            p1_begin = seg["e"]
            break

    # 1. Collect candidate start times for every unit (0..53)
    unit_starts: list[float | None] = [None] * 54

    # Track last confirmed time to stay strictly monotonic
    # First pass: high-confidence exact marker + GT keyword match
    def pick_best_num(qno: int, min_t: float, max_t: float, look_sec: float, ukey: str) -> float | None:
        cands = [t for (n, t, _si) in num_hits if n == qno and min_t <= t <= max_t]
        if not cands:
            return None
        if len(cands) == 1:
            return cands[0]
        target_kw = gt_kw.get((test_no, ukey), set())
        best_t = cands[0]
        best_score = -1
        for t in cands:
            ww = window_words(segs, t, t + look_sec)
            score = len(ww & target_kw)
            if score > best_score:
                best_score = score
                best_t = t
        return best_t

    # Part 1: Q1..Q6
    p2_cut = breaks.get("part_2", 340.0)
    cur_t = p1_begin
    for idx in range(0, 6):
        ukey, _pt, qno, _ = UNITS[idx]
        t = pick_best_num(qno, cur_t - 1.0, p2_cut, 22.0, ukey)
        if t is not None:
            unit_starts[idx] = t
            cur_t = t + 8.0

    # Part 2: Q7..Q31
    p3_cut = breaks.get("part_3", 1050.0)
    # Find "Now part 2 will begin" or first Q7 after p2_cut
    p2_begin = p2_cut
    for seg in segs:
        if p2_cut - 10 <= seg["s"] <= p2_cut + 90 and "directions" in seg["t"].lower():
            p2_begin = max(p2_begin, seg["e"] + 15.0)
    cur_t = max(p2_cut, (unit_starts[5] or 200.0) + 15.0)
    for idx in range(6, 31):
        ukey, _pt, qno, _ = UNITS[idx]
        # Narrow upper window modestly so an OCR'd stray number far away isn't picked
        max_w = min(p3_cut, cur_t + 90.0) if idx > 6 else min(p3_cut, cur_t + 160.0)
        t = pick_best_num(qno, cur_t - 1.0, max_w, 18.0, ukey)
        if t is None:
            t = pick_best_num(qno, cur_t - 1.0, p3_cut, 18.0, ukey)
        if t is not None:
            unit_starts[idx] = t
            cur_t = t + 6.0

    # Part 3: 13 groups (Q32-34 .. Q68-70)
    p4_cut = breaks.get("part_4", 2150.0)
    cur_t = max(p3_cut, (unit_starts[30] or 900.0) + 10.0)
    for idx in range(31, 44):
        ukey, _pt, qs, qe = UNITS[idx]
        cands = [t for (x, y, t, _si) in grp_hits if x == qs and cur_t - 2.0 <= t <= p4_cut]
        if not cands:
            # Also accept off-by-1 ASR slips like "Questions 32 through 34" -> x in [qs-1..qs+1]
            cands = [t for (x, y, t, _si) in grp_hits if abs(x - qs) <= 1 and cur_t - 2.0 <= t <= min(p4_cut, cur_t + 130.0)]
        if cands:
            target_kw = gt_kw.get((test_no, ukey), set())
            best_t = max(cands, key=lambda t: len(window_words(segs, t, t + 55.0) & target_kw))
            unit_starts[idx] = best_t
            cur_t = best_t + 25.0

    # Part 4: 10 groups (Q71-73 .. Q98-100)
    end_cut = breaks.get("end", dur - 1.0)
    cur_t = max(p4_cut, (unit_starts[43] or 1900.0) + 25.0)
    for idx in range(44, 54):
        ukey, _pt, qs, qe = UNITS[idx]
        cands = [t for (x, y, t, _si) in grp_hits if x == qs and cur_t - 2.0 <= t <= end_cut]
        if not cands:
            cands = [t for (x, y, t, _si) in grp_hits if abs(x - qs) <= 1 and cur_t - 2.0 <= t <= min(end_cut, cur_t + 140.0)]
        if cands:
            target_kw = gt_kw.get((test_no, ukey), set())
            best_t = max(cands, key=lambda t: len(window_words(segs, t, t + 55.0) & target_kw))
            unit_starts[idx] = best_t
            cur_t = best_t + 25.0

    # Second pass: fill any missing start timestamp by searching GT keywords in the exact monotonic bracket
    for idx in range(54):
        if unit_starts[idx] is not None:
            continue
        ukey, part, qs, qe = UNITS[idx]
        # Bracket from nearest previous and next known starts
        prev_t = p1_begin if idx == 0 else None
        for k in range(idx - 1, -1, -1):
            if unit_starts[k] is not None:
                prev_t = unit_starts[k] + (8.0 if part in (1, 2) else 28.0)
                break
        if prev_t is None:
            prev_t = p1_begin
        next_t = end_cut
        for k in range(idx + 1, 54):
            if unit_starts[k] is not None:
                next_t = unit_starts[k] - 4.0
                break

        target_kw = gt_kw.get((test_no, ukey), set())
        # Look for segments starting with "number" or "question" or highest keyword overlap in [prev_t, next_t]
        best_t = None
        best_score = -1.0
        for seg in segs:
            if seg["s"] < prev_t or seg["s"] > next_t:
                continue
            low = seg["t"].lower()
            look = 16.0 if part in (1, 2) else 50.0
            ov = len(window_words(segs, seg["s"], min(next_t, seg["s"] + look)) & target_kw)
            bonus = 0.0
            if part in (1, 2) and ("number" in low or re.match(r"^\d+[\.,]?\s", low)):
                bonus = 5.0
            elif part in (3, 4) and ("question" in low or "refer to the following" in low):
                bonus = 8.0
            sc = ov + bonus
            if sc > best_score:
                best_score = sc
                best_t = seg["s"]
        if best_t is None:
            # Linear fallback within bracket
            best_t = (prev_t + next_t) / 2.0
        unit_starts[idx] = best_t

    # Compute clean end timestamps (trimming Directions / "Go on to the next page" / long trailing silence)
    results: list[dict] = []
    for idx in range(54):
        ukey, part, qs, qe = UNITS[idx]
        s_raw = unit_starts[idx]
        assert s_raw is not None
        # Next hard boundary
        if idx == 5:
            hard_end = breaks.get("part_2", unit_starts[6] or dur)
        elif idx == 30:
            hard_end = breaks.get("part_3", unit_starts[31] or dur)
        elif idx == 43:
            hard_end = breaks.get("part_4", unit_starts[44] or dur)
        elif idx == 53:
            hard_end = breaks.get("end", dur)
        else:
            hard_end = unit_starts[idx + 1] or dur

        # Find last actual spoken segment strictly belonging to this unit (exclude "go on to the next page" / "part X")
        last_speech_end = s_raw + 5.0
        for seg in segs:
            if seg["s"] < s_raw - 0.1:
                continue
            if seg["s"] >= hard_end - 0.15:
                break
            low = seg["t"].lower().strip()
            if "go on to the next page" in low or re.match(r"^part\s+\w", low) or "directions" in low or "end of the listening" in low:
                break
            last_speech_end = max(last_speech_end, seg["e"])

        start_s = max(0.0, round(s_raw - 0.25, 3))
        end_s = min(hard_end - 0.10, round(last_speech_end + 0.65, 3))
        if end_s <= start_s + 2.0:
            end_s = min(hard_end, start_s + 12.0)

        results.append({
            "audio_id": f"L{test_no:02d}_{ukey}",
            "test_no": test_no,
            "part": part,
            "q_from": qs,
            "q_to": qe,
            "start_s": start_s,
            "end_s": round(end_s, 3),
            "duration_ms": int(round((end_s - start_s) * 1000)),
        })

    # Sanity gate
    assert len(results) == 54, f"Test {test_no}: expected 54 units, got {len(results)}"
    for i in range(1, len(results)):
        assert results[i]["start_s"] > results[i - 1]["start_s"], (
            f"Test {test_no} non-monotonic at {results[i]['audio_id']}: {results[i-1]['start_s']} -> {results[i]['start_s']}"
        )
    return results


def encode_opus_clip(src: Path, dst: Path, start_s: float | None = None, end_s: float | None = None) -> int:
    dst.parent.mkdir(parents=True, exist_ok=True)
    if dst.exists() and dst.stat().st_size > 500:
        return probe_duration_ms(dst)
    cmd = [FFMPEG, "-v", "error", "-y"]
    if start_s is not None:
        cmd += ["-ss", f"{start_s:.3f}"]
    cmd += ["-i", str(src)]
    if start_s is not None and end_s is not None:
        cmd += ["-t", f"{max(0.5, end_s - start_s):.3f}"]
    cmd += [
        "-vn", "-map_metadata", "-1",
        "-ac", "1", "-ar", "24000",
        "-c:a", "libopus", "-b:a", "24k", "-vbr", "on", "-application", "voip",
        str(dst),
    ]
    subprocess.run(cmd, check=True)
    return probe_duration_ms(dst)


def process_toeic3() -> dict[str, dict]:
    gt_kw = load_ground_truth_keywords()
    model = WhisperModel(
        "tiny.en",
        device="cpu",
        compute_type="int8",
        download_root=str(WHISPER_DIR),
        local_files_only=True,
        cpu_threads=max(4, (os.cpu_count() or 8)),
    )

    all_segs: list[dict] = []
    for tno in range(1, 11):
        asr = transcribe_test_cached(tno, model)
        seg_cache = ALIGN_CACHE_DIR / f"test_{tno:02d}_segments.json"
        segs = align_54_units(tno, asr, gt_kw)
        seg_cache.write_text(json.dumps(segs, ensure_ascii=False, indent=2), encoding="utf-8")
        # Report duration stats
        durs = [s["duration_ms"] / 1000.0 for s in segs]
        print(
            f"  [ALIGN] Test {tno:02d}: 54 units | total speech={sum(durs)/60:.1f}m "
            f"(min={min(durs):.1f}s, max={max(durs):.1f}s)",
            flush=True,
        )
        all_segs.extend(segs)

    # Parallel ffmpeg slicing + Opus encoding
    TOEIC3_SLICED_DIR.mkdir(parents=True, exist_ok=True)
    print(f"Encoding {len(all_segs)} Test 01-10 Opus clips...", flush=True)
    manifest: dict[str, dict] = {}

    def _job(item: dict) -> tuple[str, dict]:
        src = TOEIC3_AUDIO_DIR / f"toeic-listening-test-{item['test_no']:02d}.mp3"
        fname = f"{item['audio_id']}.ogg"
        dst = TOEIC3_SLICED_DIR / fname
        dur_ms = encode_opus_clip(src, dst, item["start_s"], item["end_s"])
        return item["audio_id"], {
            "id": item["audio_id"],
            "test_no": item["test_no"],
            "part": item["part"],
            "file_name": fname,
            "src_path": str(dst.relative_to(ROOT)).replace("\\", "/"),
            "duration_ms": dur_ms or item["duration_ms"],
        }

    with concurrent.futures.ThreadPoolExecutor(max_workers=8) as ex:
        for aid, rec in ex.map(_job, all_segs):
            manifest[aid] = rec
    return manifest


def process_ets2026() -> dict[str, dict]:
    json_path = ETS_DIR / "test2.json"
    if not json_path.exists():
        return {}
    ETS_COMPACT_DIR.mkdir(parents=True, exist_ok=True)
    arr = json.loads(json_path.read_text(encoding="utf-8"))
    # Deduplicate by audio filename
    jobs: list[tuple[str, int, Path]] = []
    seen_ids: set[str] = set()
    for it in arr:
        pt_s = str(it.get("part") or "")
        if pt_s not in ("Part 1", "Part 2", "Part 3", "Part 4"):
            continue
        part = int(pt_s.split()[1])
        qno = int(it.get("index"))
        au_url = str(it.get("audio_url") or "")
        src_name = Path(au_url.split("?")[0]).name
        src_path = ETS_DIR / "audio" / src_name
        if not src_path.exists():
            continue
        if part in (1, 2):
            aid = f"E26L_T2_Q{qno:03d}"
        else:
            # Group start from group_title e.g. "ETS 2026 TEST 2. PART 3.32-34"
            m = re.search(r"(\d+)\s*-\s*(\d+)", str(it.get("group_title") or ""))
            if m:
                qs, qe = int(m.group(1)), int(m.group(2))
            else:
                qs = qno - ((qno - (32 if part == 3 else 71)) % 3)
                qe = qs + 2
            aid = f"E26L_T2_P{part}_{qs:03d}_{qe:03d}"
        if aid not in seen_ids:
            seen_ids.add(aid)
            jobs.append((aid, part, src_path))

    print(f"Encoding {len(jobs)} ETS 2026 Test 2 Opus clips...", flush=True)
    manifest: dict[str, dict] = {}

    def _job(j: tuple[str, int, Path]) -> tuple[str, dict]:
        aid, part, src_path = j
        fname = f"{aid}.ogg"
        dst = ETS_COMPACT_DIR / fname
        dur_ms = encode_opus_clip(src_path, dst)
        return aid, {
            "id": aid,
            "test_no": 25,
            "part": part,
            "file_name": fname,
            "src_path": str(dst.relative_to(ROOT)).replace("\\", "/"),
            "duration_ms": dur_ms,
        }

    with concurrent.futures.ThreadPoolExecutor(max_workers=8) as ex:
        for aid, rec in ex.map(_job, jobs):
            manifest[aid] = rec
    return manifest


def process_toeic2_part1() -> dict[str, dict]:
    p1_json = TOEIC2_DIR / "backend" / "data" / "question_bank" / "part1.json"
    if not p1_json.exists():
        return {}
    TOEIC2_COMPACT_DIR.mkdir(parents=True, exist_ok=True)
    items = json.loads(p1_json.read_text(encoding="utf-8"))
    letters_dir = TOEIC2_DIR / "web" / "public" / "audio" / "letters"
    p1_audio_dir = TOEIC2_DIR / "web" / "public" / "audio" / "part1"
    manifest: dict[str, dict] = {}

    for idx, it in enumerate(items, start=1):
        raw_id = it["id"]  # toeic_part1_001
        aid = f"T2_P1_{idx:03d}"
        fname = f"{aid}.ogg"
        dst = TOEIC2_COMPACT_DIR / fname
        q_dir = p1_audio_dir / raw_id
        if not q_dir.exists():
            continue
        if not (dst.exists() and dst.stat().st_size > 500):
            # Concatenate: letter A + stmt A + 0.55s silence + letter B + stmt B + ...
            inputs: list[str] = []
            filter_parts: list[str] = []
            in_idx = 0
            for ch in ("a", "b", "c", "d"):
                l_mp3 = letters_dir / f"{ch}.mp3"
                s_mp3 = q_dir / f"{ch}.mp3"
                if l_mp3.exists():
                    inputs += ["-i", str(l_mp3)]
                    filter_parts.append(f"[{in_idx}:a]aresample=24000,aformat=channel_layouts=mono[s{in_idx}];")
                    in_idx += 1
                inputs += ["-i", str(s_mp3)]
                filter_parts.append(f"[{in_idx}:a]aresample=24000,aformat=channel_layouts=mono,apad=pad_dur=0.6[s{in_idx}];")
                in_idx += 1
            concat_in = "".join(f"[s{k}]" for k in range(in_idx))
            fc = "".join(filter_parts) + f"{concat_in}concat=n={in_idx}:v=0:a=1[out]"
            cmd = [
                FFMPEG, "-v", "error", "-y", *inputs,
                "-filter_complex", fc, "-map", "[out]",
                "-c:a", "libopus", "-b:a", "24k", "-vbr", "on", "-application", "voip",
                str(dst),
            ]
            subprocess.run(cmd, check=True)
        dur_ms = probe_duration_ms(dst)
        manifest[aid] = {
            "id": aid,
            "test_no": 0,
            "part": 1,
            "file_name": fname,
            "src_path": str(dst.relative_to(ROOT)).replace("\\", "/"),
            "duration_ms": dur_ms,
        }
    print(f"Encoded {len(manifest)} toeic2 Part 1 Opus clips.", flush=True)
    return manifest


def main() -> None:
    t0 = time.time()
    manifest: dict[str, dict] = {}
    manifest.update(process_toeic3())
    manifest.update(process_ets2026())
    manifest.update(process_toeic2_part1())

    MANIFEST_PATH.parent.mkdir(parents=True, exist_ok=True)
    MANIFEST_PATH.write_text(json.dumps(manifest, ensure_ascii=False, indent=2), encoding="utf-8")

    total_bytes = sum((ROOT / v["src_path"]).stat().st_size for v in manifest.values())
    print(
        f"\n=== AUDIO PIPELINE COMPLETE ===\n"
        f"Total clips: {len(manifest)} | Total size: {total_bytes / 1024 / 1024:.2f} MB | Elapsed: {time.time()-t0:.1f}s",
        flush=True,
    )


if __name__ == "__main__":
    main()
