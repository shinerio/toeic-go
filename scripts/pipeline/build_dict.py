"""
Populate `dict_entries` inside `resources/bank.db` from cached ECDICT CSV + TOEIC Vocabulary Check.
Filters ECDICT (~770k raw entries) down to ~80k high-value English words & phrases:
  - Every word appearing anywhere in our 1,000 TOEIC questions/passages
  - Every exam-tagged word (cet4/cet6/toefl/ielts/gre/zk/gk/ky), Oxford 3000, Collins 1-5
  - Every corpus-frequency word (bnc > 0 or frq > 0)
  - All 3,297 TOEIC Vocabulary Check entries & phrases from `bank.db`

Usage:
    uv --cache-dir .uv-cache run scripts/pipeline/build_dict.py
"""

from __future__ import annotations

import csv
import json
import re
import sqlite3
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
DB_PATH = ROOT / "resources" / "bank.db"
ECDICT_CSV = ROOT / "scripts" / "pipeline" / "cache" / "ecdict.csv"


def collect_bank_tokens(conn: sqlite3.Connection) -> tuple[set[str], dict[str, tuple[str, str]]]:
    """Collect all English tokens in our 1,000 questions/passages + all Vocabulary Check entries."""
    tokens: set[str] = set()
    toeic_vocab: dict[str, tuple[str, str]] = {}

    for sql in (
        "SELECT stem_md, options_json, vocab_json FROM questions",
        "SELECT passage_md, '', vocab_json FROM passages",
    ):
        for text_a, text_b, vocab_json in conn.execute(sql):
            for chunk in (text_a or "", text_b or ""):
                for tok in re.findall(r"[A-Za-z][A-Za-z'-]{1,35}", chunk):
                    tokens.add(tok.lower())
            if vocab_json and vocab_json != "[]":
                try:
                    for v in json.loads(vocab_json):
                        w = (v.get("word") or "").strip()
                        m = (v.get("meaning") or "").strip()
                        if w and m:
                            toeic_vocab.setdefault(w.lower(), (w, m))
                except Exception:
                    pass
    return tokens, toeic_vocab


def clean_translation(raw: str) -> str:
    """Turn multiline ECDICT translation into a crisp, readable Chinese gloss."""
    if not raw:
        return ""
    lines = [ln.strip() for ln in raw.replace("\\n", "\n").splitlines() if ln.strip()]
    # Skip [网络]/[计]/[医] noise if normal glosses exist
    normal = [ln for ln in lines if not ln.startswith("[")]
    chosen = normal if normal else lines
    return "；".join(chosen[:4])


def parse_lemma_from_exchange(exchange: str) -> str:
    """Extract base lemma from ECDICT exchange column, e.g. '0:bring/1:dp' -> 'bring'."""
    if not exchange:
        return ""
    for part in exchange.split("/"):
        if part.startswith("0:"):
            return part[2:].strip().lower()
    return ""


def populate_dict(conn: sqlite3.Connection, csv_path: Path = ECDICT_CSV) -> dict[str, int]:
    cur = conn.cursor()
    cur.executescript(
        """
        DROP TABLE IF EXISTS dict_entries;
        CREATE TABLE dict_entries (
            word_lower TEXT PRIMARY KEY,
            word TEXT NOT NULL,
            phonetic TEXT NOT NULL DEFAULT '',
            translation TEXT NOT NULL DEFAULT '',
            lemma TEXT NOT NULL DEFAULT ''
        );
        """
    )

    bank_tokens, toeic_vocab = collect_bank_tokens(conn)
    entries: dict[str, tuple[str, str, str, str]] = {}

    ecdict_kept = 0
    if csv_path.exists():
        with csv_path.open("r", encoding="utf-8", errors="replace", newline="") as f:
            reader = csv.DictReader(f)
            for row in reader:
                word = (row.get("word") or "").strip()
                if not word:
                    continue
                low = word.lower()
                # Skip noisy entries with digits or weird punctuation unless in TOEIC vocab
                if not re.fullmatch(r"[A-Za-z][A-Za-z\s'\-\.]{0,44}", word):
                    continue
                trans = clean_translation(row.get("translation") or "")
                lemma = parse_lemma_from_exchange(row.get("exchange") or "")
                if not trans and not lemma:
                    continue

                has_tag = bool((row.get("tag") or "").strip())
                has_collins = bool((row.get("collins") or "").strip())
                has_oxford = bool((row.get("oxford") or "").strip())
                bnc = int(row.get("bnc") or 0) if (row.get("bnc") or "").isdigit() else 0
                frq = int(row.get("frq") or 0) if (row.get("frq") or "").isdigit() else 0

                keep = (
                    low in bank_tokens
                    or low in toeic_vocab
                    or has_tag
                    or has_collins
                    or has_oxford
                    or (0 < bnc <= 45000)
                    or (0 < frq <= 45000)
                )
                if not keep:
                    continue

                phonetic = (row.get("phonetic") or "").strip()
                if low not in entries:
                    entries[low] = (word, phonetic, trans, lemma)
                    ecdict_kept += 1

    # Merge TOEIC Vocabulary Check entries (adds multi-word TOEIC phrases & fills any gaps)
    toeic_added = 0
    for low, (word, meaning) in toeic_vocab.items():
        if low not in entries:
            entries[low] = (word, "", meaning, "")
            toeic_added += 1
        else:
            w, ph, tr, lem = entries[low]
            if not tr:
                entries[low] = (w, ph, meaning, lem)

    cur.executemany(
        "INSERT OR REPLACE INTO dict_entries(word_lower, word, phonetic, translation, lemma) VALUES (?, ?, ?, ?, ?)",
        [(low, w, ph, tr, lem) for low, (w, ph, tr, lem) in entries.items()],
    )
    cur.execute(
        "INSERT OR REPLACE INTO meta(key, value) VALUES ('dict_count', ?)",
        (str(len(entries)),),
    )
    conn.commit()
    cur.execute("VACUUM")
    return {
        "bank_tokens": len(bank_tokens),
        "ecdict_kept": ecdict_kept,
        "toeic_phrases_added": toeic_added,
        "total_dict_entries": len(entries),
    }


def main() -> int:
    if not DB_PATH.exists():
        print(f"Missing {DB_PATH}, run build_bank.py first.")
        return 1
    if not ECDICT_CSV.exists():
        print(f"Missing {ECDICT_CSV}. Download ECDICT CSV first.")
        return 1

    conn = sqlite3.connect(DB_PATH)
    stats = populate_dict(conn, ECDICT_CSV)
    conn.close()
    size_mb = DB_PATH.stat().st_size / 1024 / 1024
    print(json.dumps({**stats, "bank_db_mb": round(size_mb, 2)}, ensure_ascii=False, indent=2))
    return 0


if __name__ == "__main__":
    sys.exit(main())
