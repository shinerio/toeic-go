"""
Import 5 verified open-source TOEIC Reading question banks into `resources/bank.db`
without touching existing Test 01-10 (`R01..R10`) or earlier extras (`T2_*`, `N1_*`):

  1. GrittingLeo/toeic-four-tests     -> test_no = 11..14 (400 complete reading Qs, Simplified CN)
  2. GBgggg/ncue-ee-blackcat (10 sets)-> test_no = 15..24 (1,000 complete reading Qs, T2S CN)
     + orig-toeic_part5.json          -> test_no = 0      (66 Part 5 Qs, T2S CN)
  3. kdeppaei/toeic-question-ocean    -> test_no = 0      (464 reading Qs across P5/6/7, T2S CN)
  4. wokhyu/toeic-ielts-study         -> test_no = 0      (209 reading Qs P5/P7, EN)
  5. phatledinh/LMS-Toeic (2026 T2 P5)-> test_no = 0      (30 ETS-2026 Part 5 Qs, EN)

Usage:
    uv run --cache-dir .uv-cache --with zhconv python scripts/pipeline/import_open_banks.py
"""

from __future__ import annotations

import html
import json
import re
import sqlite3
import subprocess
from pathlib import Path

try:
    import zhconv  # type: ignore

    def t2s(text: str) -> str:
        return zhconv.convert(text, "zh-cn") if text else ""
except ImportError:
    def t2s(text: str) -> str:
        return text or ""

ROOT = Path(__file__).resolve().parents[2]
DB_PATH = ROOT / "resources" / "bank.db"
EXT_DIR = ROOT / "scripts" / "pipeline" / "cache" / "ext_banks"

# Prefixes owned exclusively by this importer (safe for idempotent re-runs)
OWNED_Q_PREFIXES = ("FT", "GM", "BCP5_", "QO_", "WK_", "E26_")
OWNED_P_PREFIXES = ("FT", "GM", "QO_", "WK_")


def strip_html(raw: str) -> str:
    if not raw:
        return ""
    s = html.unescape(raw)
    s = re.sub(r"<br\s*/?>", "\n", s, flags=re.I)
    s = re.sub(r"</p\s*>", "\n\n", s, flags=re.I)
    s = re.sub(r"</(div|li|tr|h[1-6])\s*>", "\n", s, flags=re.I)
    s = re.sub(r"<(b|strong)\b[^>]*>(.*?)</\1>", r"**\2**", s, flags=re.I | re.S)
    s = re.sub(r"<[^>]+>", "", s)
    s = html.unescape(s)
    s = re.sub(r"\r\n?", "\n", s)
    s = re.sub(r"[ \t]+\n", "\n", s)
    s = re.sub(r"\n{3,}", "\n\n", s)
    return s.strip()


def clean_punct(text: str) -> str:
    if not text:
        return ""
    # Fix occasional OCR full-width commas inside English sentences
    s = re.sub(r"([A-Za-z0-9_])，(\s*)", r"\1, ", text)
    s = re.sub(r"[ \t]+\n", "\n", s)
    s = re.sub(r"\n{3,}", "\n\n", s)
    return s.strip()


def norm_key(part: int, stem: str, opts: dict[str, str]) -> str:
    s = re.sub(r"\s+", " ", (stem or "").lower()).strip()
    o = "|".join(re.sub(r"\s+", " ", opts.get(k, "").lower()).strip() for k in ("A", "B", "C", "D"))
    return f"{part}::{s[:160]}::{o}"


def classify_category(part: int, raw_cat: str = "", stem: str = "", expl: str = "") -> str:
    low = f"{raw_cat} {expl}".lower()
    if part in (5, 6):
        if part == 6 and any(k in low for k in ("句子插入", "插入", "整句", "sentence insertion", "填入句子")):
            return "句子插入"
        if part == 6 and any(k in low for k in ("衔接", "承接", "语境", "上下文", "上下文", "轉折", "转折")):
            return "篇章句意衔接"
        if any(k in low for k in ("时态", "時態", "语态", "語態", "被动", "被動", "虚拟", "虛擬", "假设", "假設", "倒装", "倒裝", "主谓", "主謂", "情态", "tense", "passive", "subjunctive", "inversion", "modal")):
            return "动词时态与语态"
        if any(k in low for k in ("非谓语", "分词", "分詞", "不定式", "动名词", "動名詞", "gerund", "infinitive", "participle", "reduced")):
            return "非谓语动词"
        if any(k in low for k in ("介词", "介詞", "介系", "固定搭配", "搭配", "preposition", "collocation")):
            return "介词与固定搭配"
        if any(k in low for k in ("连词", "連詞", "连接词", "連接詞", "从句", "從句", "子句", "关系", "關係", "conjunction", "clause", "relative")):
            return "连词与从句"
        if any(k in low for k in ("代词", "代詞", "代名", "限定词", "限定詞", "冠词", "冠詞", "所有格", "pronoun", "determiner")):
            return "代词与限定词"
        if any(k in low for k in ("比较", "比較", "最高级", "最高級", "comparative", "superlative")):
            return "比较级与修饰"
        if any(k in low for k in ("词性", "詞性", "词形", "詞形", "名词", "名詞", "形容词", "形容詞", "副词", "副詞", "word form", "part of speech")):
            return "词性辨析"
        return "词汇语义辨析"

    sl = (stem or "").lower()
    if " not " in f" {sl} " or "true about" in sl or "except" in sl or "排除" in low:
        return "排除题(NOT/TRUE)"
    if any(k in sl for k in ("purpose", "why did", "why is", "mainly about", "what is the main")) or "主旨" in low or "目的" in low:
        return "主旨与目的"
    if any(k in sl for k in ("imply", "implied", "infer", "most likely", "suggest", "indicated")) or "推理" in low or "推論" in low or "暗示" in low:
        return "推理与暗示"
    if "closest in meaning" in sl or "同义" in low or "同義" in low:
        return "同义替换词汇"
    if "where does the sentence" in sl or "which of the positions" in sl or "插入" in low:
        return "句子插入"
    if any(k in low for k in ("跨文档", "跨文檔", "多篇", "双篇", "雙篇", "三篇", "综合", "綜合", "double", "triple")):
        return "跨文档综合推理"
    return "细节定位"


def guess_passage_type(text: str, part: int, num_docs: int = 1) -> str:
    if num_docs >= 3:
        return "triple"
    if num_docs == 2:
        return "double"
    low = (text or "")[:300].lower()
    if "subject:" in low or "from:" in low and "to:" in low:
        return "email"
    if "memo" in low or "memorandum" in low:
        return "memo"
    if "dear " in low:
        return "letter"
    if "notice" in low or "announcement" in low or "attention" in low:
        return "notice"
    if "article" in low or "by " in low[:80]:
        return "article"
    if "sale" in low or "discount" in low or "offer" in low:
        return "advertisement"
    return "passage"


def valid_opts(opts: dict[str, str]) -> bool:
    return set(opts.keys()) == {"A", "B", "C", "D"} and all(
        isinstance(opts[k], str) and opts[k].strip() != "" for k in ("A", "B", "C", "D")
    )


def parse_four_tests_vocab(extra: str) -> list[dict[str, str]]:
    if not extra:
        return []
    out: list[dict[str, str]] = []
    # Match "word 中文释义" pairs conservatively; keep raw extra in explanation if complex
    for m in re.finditer(r"([A-Za-z][A-Za-z\- ]{1,28})\s+([\u4e00-\u9fff][\u4e00-\u9fff；;，,、…（）()a-zA-Z0-9]{1,28})", extra):
        w = m.group(1).strip()
        mean = m.group(2).strip()
        if 2 <= len(w) <= 28 and len(w.split()) <= 3:
            out.append({"word": w, "meaning": mean})
        if len(out) >= 10:
            break
    return out


def import_four_tests(cur: sqlite3.Cursor, seen: set[str]) -> dict[str, int]:
    """GrittingLeo/toeic-four-tests -> Test 11..14 (400 reading questions)."""
    stats = {"questions": 0, "passages": 0, "skipped": 0}
    folder = EXT_DIR / "four_tests"
    for idx in range(1, 5):
        p = folder / f"test{idx}.json"
        if not p.exists():
            continue
        data = json.loads(p.read_text(encoding="utf-8"))
        test_no = 10 + idx  # 11..14
        groups_by_id = {g["id"]: g for g in data.get("groups", [])}

        # Pre-index reading passages (Part 6 & 7)
        created_passages: set[str] = set()
        for q in data.get("questions", []):
            part = int(q.get("part") or 0)
            if part not in (5, 6, 7):
                continue
            q_no = int(q.get("number") or 0)
            ans = str(q.get("answer") or "").strip().upper()
            raw_opts = q.get("options") or []
            opts = {str(o["key"]).strip().upper(): clean_punct(str(o.get("text") or "")) for o in raw_opts if "key" in o}
            if ans not in ("A", "B", "C", "D") or not valid_opts(opts):
                stats["skipped"] += 1
                continue

            stem = clean_punct(str(q.get("stem") or ""))
            if part in (5, 7) and not stem:
                stats["skipped"] += 1
                continue

            passage_id = None
            gid = q.get("groupId")
            if part in (6, 7) and gid and gid in groups_by_id:
                grp = groups_by_id[gid]
                ptext = clean_punct(str(grp.get("text") or ""))
                if not ptext:
                    stats["skipped"] += 1
                    continue
                passage_id = f"FT{test_no}_P{part}_{grp.get('start', q_no)}_{grp.get('end', q_no)}"
                if passage_id not in created_passages:
                    created_passages.add(passage_id)
                    cur.execute(
                        """
                        INSERT OR REPLACE INTO passages (
                            id, test_no, part, passage_type, q_from, q_to,
                            passage_md, translation_zh, vocab_json, source_pages_json
                        ) VALUES (?, ?, ?, ?, ?, ?, ?, '', '[]', '[]')
                        """,
                        (
                            passage_id,
                            test_no,
                            part,
                            guess_passage_type(ptext, part),
                            int(grp.get("start") or q_no),
                            int(grp.get("end") or q_no),
                            ptext,
                        ),
                    )
                    stats["passages"] += 1

            expl = clean_punct(str(q.get("text") or ""))
            extra = clean_punct(str(q.get("extra") or ""))
            vocab = parse_four_tests_vocab(extra)
            if extra and not vocab:
                expl = f"{expl}\n\n**词汇与补充**\n{extra}".strip()

            cat = classify_category(part, str(q.get("tag") or ""), stem, expl)
            qid = f"FT{test_no}_Q{q_no}"
            cur.execute(
                """
                INSERT OR REPLACE INTO questions (
                    id, test_no, part, q_no, passage_id, stem_md, options_json,
                    answer, translation_zh, explanation_md, vocab_json,
                    category, source_pages_json, audio_id
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, '', ?, ?, ?, '[]', NULL)
                """,
                (
                    qid,
                    test_no,
                    part,
                    q_no,
                    passage_id,
                    stem,
                    json.dumps(opts, ensure_ascii=False),
                    ans,
                    expl,
                    json.dumps(vocab, ensure_ascii=False),
                    cat,
                ),
            )
            seen.add(norm_key(part, stem, opts))
            stats["questions"] += 1
    return stats


def import_blackcat(cur: sqlite3.Cursor, seen: set[str]) -> dict[str, int]:
    """GBgggg/ncue-ee-blackcat: 10 full reading mock sets (Test 15..24) + 66 Part 5 drill Qs."""
    stats = {"mock_questions": 0, "mock_passages": 0, "p5_questions": 0, "skipped": 0}
    letters = ["A", "B", "C", "D"]

    # 1. 10 full mock sets (gmock-toeic_mock.json)
    gmock_path = EXT_DIR / "blackcat" / "gmock-toeic_mock.json"
    if gmock_path.exists():
        bc = json.loads(gmock_path.read_text(encoding="utf-8"))
        groups = bc.get("groups") or {}

        by_unit: dict[str, list[dict]] = {}
        for q in bc.get("questions", []):
            u = (q.get("unit") or [""])[0]
            by_unit.setdefault(u, []).append(q)

        for unit_idx in range(1, 11):
            ukey = f"{unit_idx:02d}"
            u_qs = by_unit.get(ukey, [])
            if len(u_qs) < 194:
                continue
            reading_qs = u_qs[94:194]  # Q101..Q200 (30 P5 + 16 P6 + 54 P7)
            test_no = 14 + unit_idx  # 15..24

            # Precompute q_from / q_to per group
            grp_bounds: dict[str, list[int]] = {}
            for offset, q in enumerate(reading_qs):
                q_no = 101 + offset
                gk = q.get("grp")
                if gk:
                    grp_bounds.setdefault(gk, []).append(q_no)

            created_passages: set[str] = set()
            for offset, q in enumerate(reading_qs):
                q_no = 101 + offset
                part = 5 if q_no <= 130 else (6 if q_no <= 146 else 7)
                raw_opts = q.get("options") or []
                if len(raw_opts) != 4:
                    stats["skipped"] += 1
                    continue
                opts = {letters[i]: str(raw_opts[i]).strip() for i in range(4)}
                cidx = int(q.get("correctIdx", -1))
                if not (0 <= cidx < 4) or not valid_opts(opts):
                    stats["skipped"] += 1
                    continue
                ans = letters[cidx]
                stem = str(q.get("q") or "").strip()
                if part == 6 and stem.lower().startswith("choose the best answer for blank"):
                    stem = ""

                passage_id = None
                gk = q.get("grp")
                if part in (6, 7) and gk and gk in groups:
                    gobj = groups[gk]
                    ptext = str(gobj.get("text") or "").strip()
                    if not ptext:
                        stats["skipped"] += 1
                        continue
                    passage_id = f"GM{test_no}_{gk}"
                    if passage_id not in created_passages:
                        created_passages.add(passage_id)
                        qnums = grp_bounds.get(gk, [q_no])
                        num_docs = len(re.findall(r"(?:^|\n)={3,}|(?:^|\n)---+\s*(?:Document|Text|Message|Email|Passage)", ptext, flags=re.I)) + 1
                        cur.execute(
                            """
                            INSERT OR REPLACE INTO passages (
                                id, test_no, part, passage_type, q_from, q_to,
                                passage_md, translation_zh, vocab_json, source_pages_json
                            ) VALUES (?, ?, ?, ?, ?, ?, ?, '', '[]', '[]')
                            """,
                            (
                                passage_id,
                                test_no,
                                part,
                                guess_passage_type(ptext, part, num_docs),
                                min(qnums),
                                max(qnums),
                                ptext,
                            ),
                        )
                        stats["mock_passages"] += 1

                expl_raw = q.get("explain")
                expl_text = expl_raw.get("text", "") if isinstance(expl_raw, dict) else str(expl_raw or "")
                expl = t2s(expl_text).strip()
                cat = classify_category(part, "", stem, expl)
                qid = f"GM{test_no}_Q{q_no}"
                cur.execute(
                    """
                    INSERT OR REPLACE INTO questions (
                        id, test_no, part, q_no, passage_id, stem_md, options_json,
                        answer, translation_zh, explanation_md, vocab_json,
                        category, source_pages_json, audio_id
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, '', ?, '[]', ?, '[]', NULL)
                    """,
                    (
                        qid,
                        test_no,
                        part,
                        q_no,
                        passage_id,
                        stem,
                        json.dumps(opts, ensure_ascii=False),
                        ans,
                        expl,
                        cat,
                    ),
                )
                seen.add(norm_key(part, stem, opts))
                stats["mock_questions"] += 1

    # 2. orig-toeic_part5.json -> test_no = 0
    op5_path = EXT_DIR / "blackcat" / "orig-toeic_part5.json"
    if op5_path.exists():
        op5 = json.loads(op5_path.read_text(encoding="utf-8"))
        for idx, q in enumerate(op5.get("questions", []), start=1):
            raw_opts = q.get("options") or []
            if len(raw_opts) != 4:
                continue
            opts = {letters[i]: str(raw_opts[i]).strip() for i in range(4)}
            cidx = int(q.get("correctIdx", -1))
            stem = str(q.get("q") or "").strip()
            if not (0 <= cidx < 4) or not stem or not valid_opts(opts):
                continue
            nk = norm_key(5, stem, opts)
            if nk in seen:
                continue
            seen.add(nk)
            expl_raw = q.get("explain")
            expl_text = expl_raw.get("text", "") if isinstance(expl_raw, dict) else str(expl_raw or "")
            expl = t2s(expl_text).strip()
            cat = classify_category(5, "", stem, expl)
            cur.execute(
                """
                INSERT OR REPLACE INTO questions (
                    id, test_no, part, q_no, passage_id, stem_md, options_json,
                    answer, translation_zh, explanation_md, vocab_json,
                    category, source_pages_json, audio_id
                ) VALUES (?, 0, 5, ?, NULL, ?, ?, ?, '', ?, '[]', ?, '[]', NULL)
                """,
                (f"BCP5_{idx:03d}", 2000 + idx, stem, json.dumps(opts, ensure_ascii=False), letters[cidx], expl, cat),
            )
            stats["p5_questions"] += 1
    return stats


def import_question_ocean(cur: sqlite3.Cursor, seen: set[str]) -> dict[str, int]:
    """kdeppaei/toeic-question-ocean (question-bank.js + v28/v29/v30) -> test_no = 0."""
    stats = {"questions": 0, "passages": 0, "skipped": 0, "dupes": 0}
    letters = ["A", "B", "C", "D"]
    folder = EXT_DIR / "question_ocean"
    node_code = r"""
const fs = require('fs'), vm = require('vm'), path = require('path');
const dir = process.argv[1];
const ctx = { window: { BUILTIN_BANK: [] } };
for (const f of ['question-bank.js','question-bank-v28.js','question-bank-v29.js','question-bank-v30.js']) {
  const fp = path.join(dir, f);
  if (fs.existsSync(fp)) vm.runInNewContext(fs.readFileSync(fp, 'utf8'), ctx);
}
process.stdout.write(JSON.stringify(ctx.window.BUILTIN_BANK));
"""
    res = subprocess.run(
        ["node", "-e", node_code, str(folder)],
        capture_output=True,
        text=True,
        encoding="utf-8",
        check=True,
    )
    items = json.loads(res.stdout)

    # Group Part 6/7 items that share identical passage text
    passage_id_map: dict[tuple[int, str], str] = {}
    passage_qnums: dict[str, list[int]] = {}
    staged: list[tuple] = []
    q_seq = 3000

    for item in items:
        part_s = str(item.get("part") or "").strip()
        if part_s not in ("5", "6", "7"):
            continue
        part = int(part_s)
        choices = item.get("choices") or []
        if len(choices) != 4:
            stats["skipped"] += 1
            continue
        opts = {letters[i]: str(choices[i]).strip() for i in range(4)}
        ans_raw = item.get("answer")
        if isinstance(ans_raw, int) and 0 <= ans_raw < 4:
            ans = letters[ans_raw]
        elif str(ans_raw).strip().upper() in letters:
            ans = str(ans_raw).strip().upper()
        else:
            stats["skipped"] += 1
            continue

        stem = str(item.get("prompt") or "").strip()
        if not valid_opts(opts) or (part in (5, 7) and not stem):
            stats["skipped"] += 1
            continue

        nk = norm_key(part, stem, opts)
        if nk in seen:
            stats["dupes"] += 1
            continue
        seen.add(nk)

        q_seq += 1
        passage_id = None
        ptext = str(item.get("passage") or "").strip()
        if part in (6, 7):
            if not ptext:
                stats["skipped"] += 1
                continue
            pkey = (part, ptext)
            if pkey not in passage_id_map:
                pid = f"QO_P{part}_{len(passage_id_map) + 1:03d}"
                passage_id_map[pkey] = pid
                passage_qnums[pid] = []
            passage_id = passage_id_map[pkey]
            passage_qnums[passage_id].append(q_seq)

        raw_id = re.sub(r"[^A-Za-z0-9_-]", "_", str(item.get("id") or f"Q{q_seq}"))
        qid = f"QO_{raw_id}_{q_seq}"
        diff = str(item.get("difficulty") or "").strip()
        expl = t2s(str(item.get("explanation") or "").strip())
        if diff:
            expl = f"**难度目标：{diff} 分**\n\n{expl}" if expl else f"**难度目标：{diff} 分**"
        trans = t2s(str(item.get("translation") or "").strip())
        raw_cat = t2s(str(item.get("category") or ""))
        cat = classify_category(part, raw_cat, stem, expl)
        staged.append((qid, part, q_seq, passage_id, stem, opts, ans, trans, expl, cat))

    # Insert passages first
    for (part, ptext), pid in passage_id_map.items():
        qnums = passage_qnums[pid]
        cur.execute(
            """
            INSERT OR REPLACE INTO passages (
                id, test_no, part, passage_type, q_from, q_to,
                passage_md, translation_zh, vocab_json, source_pages_json
            ) VALUES (?, 0, ?, ?, ?, ?, ?, '', '[]', '[]')
            """,
            (pid, part, guess_passage_type(ptext, part), min(qnums), max(qnums), ptext),
        )
        stats["passages"] += 1

    # Insert questions
    for qid, part, q_no, passage_id, stem, opts, ans, trans, expl, cat in staged:
        cur.execute(
            """
            INSERT OR REPLACE INTO questions (
                id, test_no, part, q_no, passage_id, stem_md, options_json,
                answer, translation_zh, explanation_md, vocab_json,
                category, source_pages_json, audio_id
            ) VALUES (?, 0, ?, ?, ?, ?, ?, ?, ?, ?, '[]', ?, '[]', NULL)
            """,
            (qid, part, q_no, passage_id, stem, json.dumps(opts, ensure_ascii=False), ans, trans, expl, cat),
        )
        stats["questions"] += 1

    return stats


def import_wokhyu(cur: sqlite3.Cursor, seen: set[str]) -> dict[str, int]:
    """wokhyu/toeic-ielts-study (Part 5 & Part 7) -> test_no = 0 (drops Vietnamese explanations)."""
    stats = {"p5": 0, "p7": 0, "passages": 0, "dupes": 0, "skipped": 0}
    folder = EXT_DIR / "wokhyu"
    q_seq = 5000

    # Part 5
    p5_path = folder / "part5.json"
    if p5_path.exists():
        data = json.loads(p5_path.read_text(encoding="utf-8"))
        for s in data.get("sets", []):
            for q in s.get("questions", []):
                stem = strip_html(str(q.get("stem_html") or ""))
                opts = {
                    str(o["label"]).strip().upper(): strip_html(str(o.get("html") or ""))
                    for o in (q.get("options") or [])
                    if "label" in o
                }
                ans = str(q.get("answer") or "").strip().upper()
                if not stem or ans not in ("A", "B", "C", "D") or not valid_opts(opts):
                    stats["skipped"] += 1
                    continue
                nk = norm_key(5, stem, opts)
                if nk in seen:
                    stats["dupes"] += 1
                    continue
                seen.add(nk)
                q_seq += 1
                tags = " ".join(q.get("tags") or [])
                cat = classify_category(5, tags, stem, "")
                qid = f"WK_P5_{q_seq}"
                cur.execute(
                    """
                    INSERT OR REPLACE INTO questions (
                        id, test_no, part, q_no, passage_id, stem_md, options_json,
                        answer, translation_zh, explanation_md, vocab_json,
                        category, source_pages_json, audio_id
                    ) VALUES (?, 0, 5, ?, NULL, ?, ?, ?, '', '', '[]', ?, '[]', NULL)
                    """,
                    (qid, q_seq, stem, json.dumps(opts, ensure_ascii=False), ans, cat),
                )
                stats["p5"] += 1

    # Part 7
    p7_path = folder / "part7.json"
    if p7_path.exists():
        data = json.loads(p7_path.read_text(encoding="utf-8"))
        for s_idx, s in enumerate(data.get("sets", []), start=1):
            stim = s.get("stimulus") or {}
            ptext = strip_html(str(stim.get("html") or stim.get("text") or ""))
            if not ptext:
                stats["skipped"] += len(s.get("questions", []))
                continue
            valid_qs = []
            for q in s.get("questions", []):
                stem = strip_html(str(q.get("stem_html") or ""))
                opts = {
                    str(o["label"]).strip().upper(): strip_html(str(o.get("html") or ""))
                    for o in (q.get("options") or [])
                    if "label" in o
                }
                ans = str(q.get("answer") or "").strip().upper()
                if not stem or ans not in ("A", "B", "C", "D") or not valid_opts(opts):
                    stats["skipped"] += 1
                    continue
                nk = norm_key(7, stem, opts)
                if nk in seen:
                    stats["dupes"] += 1
                    continue
                seen.add(nk)
                q_seq += 1
                valid_qs.append((q_seq, stem, opts, ans, " ".join(q.get("tags") or [])))

            if not valid_qs:
                continue
            pid = f"WK_P7_{s_idx:03d}"
            cur.execute(
                """
                INSERT OR REPLACE INTO passages (
                    id, test_no, part, passage_type, q_from, q_to,
                    passage_md, translation_zh, vocab_json, source_pages_json
                ) VALUES (?, 0, 7, ?, ?, ?, ?, '', '[]', '[]')
                """,
                (pid, guess_passage_type(ptext, 7), valid_qs[0][0], valid_qs[-1][0], ptext),
            )
            stats["passages"] += 1
            for q_no, stem, opts, ans, tags in valid_qs:
                cat = classify_category(7, tags, stem, "")
                cur.execute(
                    """
                    INSERT OR REPLACE INTO questions (
                        id, test_no, part, q_no, passage_id, stem_md, options_json,
                        answer, translation_zh, explanation_md, vocab_json,
                        category, source_pages_json, audio_id
                    ) VALUES (?, 0, 7, ?, ?, ?, ?, ?, '', '', '[]', ?, '[]', NULL)
                    """,
                    (f"WK_P7_{q_no}", q_no, pid, stem, json.dumps(opts, ensure_ascii=False), ans, cat),
                )
                stats["p7"] += 1
    return stats


def import_lms_2026_part5(cur: sqlite3.Cursor, seen: set[str]) -> dict[str, int]:
    """phatledinh/LMS-Toeic: ETS 2026 Test 2 Part 5 (clean text, valid answers) -> test_no = 0."""
    stats = {"questions": 0, "dupes": 0, "skipped": 0}
    p = EXT_DIR / "lms_2026" / "test2.json"
    if not p.exists():
        return stats
    arr = json.loads(p.read_text(encoding="utf-8"))
    q_seq = 6000
    for item in arr:
        if item.get("part") != "Part 5":
            continue
        stem = strip_html(str(item.get("sub_question_title") or ""))
        stem = re.sub(r"^\d+\.\s*", "", stem).strip()
        opts = {
            str(c["choice"]).strip().upper(): strip_html(str(c.get("text") or ""))
            for c in (item.get("choices") or [])
            if "choice" in c
        }
        corrects = item.get("correct_choices") or []
        ans = str(corrects[0]).strip().upper() if corrects else ""
        if not stem or ans not in ("A", "B", "C", "D") or not valid_opts(opts):
            stats["skipped"] += 1
            continue
        nk = norm_key(5, stem, opts)
        if nk in seen:
            stats["dupes"] += 1
            continue
        seen.add(nk)
        q_seq += 1
        cat = classify_category(5, "", stem, "")
        cur.execute(
            """
            INSERT OR REPLACE INTO questions (
                id, test_no, part, q_no, passage_id, stem_md, options_json,
                answer, translation_zh, explanation_md, vocab_json,
                category, source_pages_json, audio_id
            ) VALUES (?, 0, 5, ?, NULL, ?, ?, ?, '', '', '[]', ?, '[]', NULL)
            """,
            (f"E26_T2_Q{item.get('index', q_seq)}", q_seq, stem, json.dumps(opts, ensure_ascii=False), ans, cat),
        )
        stats["questions"] += 1
    return stats


def main() -> None:
    conn = sqlite3.connect(DB_PATH)
    conn.execute("PRAGMA foreign_keys = ON")
    cur = conn.cursor()

    # Clean ONLY rows previously imported by this script (100% idempotent, NEVER touches Test 01-10 or T2/N1)
    for pref in OWNED_Q_PREFIXES:
        cur.execute("DELETE FROM questions WHERE id LIKE ?", (f"{pref}%",))
    for pref in OWNED_P_PREFIXES:
        cur.execute("DELETE FROM passages WHERE id LIKE ?", (f"{pref}%",))

    # Build dedup set from existing preserved questions
    seen: set[str] = set()
    for part, stem, opts_s in cur.execute("SELECT part, stem_md, options_json FROM questions"):
        try:
            seen.add(norm_key(part, stem, json.loads(opts_s)))
        except Exception:
            pass
    base_count = cur.execute("SELECT COUNT(*) FROM questions").fetchone()[0]
    print(f"Preserved baseline questions: {base_count}")

    s1 = import_four_tests(cur, seen)
    print("1. four_tests (Test 11-14): ", s1)

    s2 = import_blackcat(cur, seen)
    print("2. blackcat   (Test 15-24+P5):", s2)

    s3 = import_question_ocean(cur, seen)
    print("3. question_ocean (Pool):   ", s3)

    s4 = import_wokhyu(cur, seen)
    print("4. wokhyu         (Pool):   ", s4)

    s5 = import_lms_2026_part5(cur, seen)
    print("5. lms_2026 P5    (Pool):   ", s5)

    conn.commit()

    # Strict Integrity Verification Gate
    total_q = cur.execute("SELECT COUNT(*) FROM questions").fetchone()[0]
    total_p = cur.execute("SELECT COUNT(*) FROM passages").fetchone()[0]
    by_part = cur.execute("SELECT part, COUNT(*) FROM questions GROUP BY part ORDER BY part").fetchall()
    by_test = cur.execute("SELECT test_no, COUNT(*) FROM questions GROUP BY test_no ORDER BY test_no").fetchall()
    bad_ans = cur.execute("SELECT COUNT(*) FROM questions WHERE answer NOT IN ('A','B','C','D')").fetchone()[0]
    bad_fk = cur.execute("SELECT COUNT(*) FROM questions WHERE passage_id IS NOT NULL AND passage_id NOT IN (SELECT id FROM passages)").fetchone()[0]
    bad_opt = sum(1 for (s,) in cur.execute("SELECT options_json FROM questions") if not valid_opts(json.loads(s)))

    print(f"\n=== FINAL BANK.DB SUMMARY ===")
    print(f"Total questions: {total_q} (+{total_q - base_count} newly imported)")
    print(f"Total passages:  {total_p}")
    print(f"By part:         {by_part}")
    print(f"Test sets count: {len([t for t,_ in by_test if t >= 1])} full sets (Test 01..{max(t for t,_ in by_test)}) + pool={dict(by_test).get(0, 0)}")
    print(f"Integrity -> bad_ans={bad_ans} | bad_fk={bad_fk} | bad_opt={bad_opt}")
    assert bad_ans == 0 and bad_fk == 0 and bad_opt == 0, "Integrity check failed!"
    print("ALL INTEGRITY CHECKS PASSED!")
    conn.close()


if __name__ == "__main__":
    main()
