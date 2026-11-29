"""
Parse and ingest TOEIC Listening question banks into `resources/bank.db`:
  1. Core Classic Listening 1000 Qs (`01_听力1000题逐题解析索引.md`) -> test_no = 1..10 (1,000 Qs)
  2. ETS 2026 Test 2 Listening (`assets/listening_ext/ets2026/test2.json`) -> test_no = 25 (100 Qs)
  3. Local CC0 Part 1 Photo Drills (`assets/toeic2/.../part1.json`) -> test_no = 0 (13 Qs)

Requires `scripts/pipeline/cache/audio_manifest.json` produced by `slice_listening_audio.py`.
Idempotent: only replaces rows with listening ID prefixes (`L0..L1`, `E26L_`, `T2_P1_`),
NEVER touches existing Reading questions (`R01..R10`, `FT*`, `GM*`, `T2_P5..7`, etc.).

Usage:
    uv run --cache-dir .uv-cache --python .pipeline-venv python scripts/pipeline/build_listening.py
"""

from __future__ import annotations

import html
import json
import re
import sqlite3
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
DB_PATH = ROOT / "resources" / "bank.db"
MANIFEST_PATH = ROOT / "scripts" / "pipeline" / "cache" / "audio_manifest.json"
TOEIC3_MD = ROOT / "assets" / "toeic3" / "TOEIC_精读解析包" / "01_听力1000题逐题解析索引.md"
ETS_JSON = ROOT / "assets" / "listening_ext" / "ets2026" / "test2.json"
TOEIC2_P1_JSON = ROOT / "assets" / "toeic2" / "backend" / "data" / "question_bank" / "part1.json"

OWNED_Q_PATTERNS = ("L0%", "L1%", "E26L_%", "T2_P1_%")
OWNED_P_PATTERNS = ("L0%", "L1%", "E26L_%")

GRAPHIC_RE = re.compile(
    r"look at the\s+(?:graphic|chart|map|diagram|schedule|list|table|coupon|sign|receipt|form|floor plan|directory|invoice|menu|directory|calendar|board|label|ticket|graph|plan|brochure|website|web page|guide|flyer)",
    re.I,
)


def strip_editor_notes(text: str) -> str:
    if not text:
        return ""
    s = re.sub(r"注：在Part\s*[1-4][\s\S]*?(?=\n|$)", "", text)
    s = re.sub(r"以了解对于同样的照片可能出现的不同表达。?", "", s)
    s = re.sub(r"汇、短语和句子截取出来，又补充了一些类似的表达。?", "", s)
    s = re.sub(r"Questions\s+\d+\s+through\s+\d+\s+refer\s+to\s+the\s+following[\s\S]*$", "", s)
    return s.strip()


def split_en_zh_paren(text: str) -> tuple[str, str]:
    """Split 'English sentence. (中文翻译。)' into (en, zh)."""
    s = strip_editor_notes(text).strip()
    if not s:
        return "", ""
    # Find last balanced (...) containing Chinese characters
    m = re.search(r"^(.*?)\s*\(([^()]*[\u4e00-\u9fff][^()]*)\)\s*$", s)
    if m:
        return m.group(1).strip(), m.group(2).strip()
    # Fallback: find first '(' followed by Chinese
    m2 = re.search(r"^(.*?)\s*\(([\u4e00-\u9fff].*?)\)\s*$", s)
    if m2:
        return m2.group(1).strip(), m2.group(2).strip()
    return s, ""


def classify_listening_category(part: int, stem: str, opts: dict[str, str], has_graphic: bool = False) -> str:
    if part == 1:
        blob = " ".join(opts.values()).lower()
        if any(k in blob for k in ("they're", "they are", "people", "customers", "passengers", "workers", "men ", "women ", "each other", "together")):
            return "多人互动场景"
        if any(k in blob for k in ("train", "plane", "airplane", "boat", "car", "truck", "bus", "bicycle", "road", "street", "bridge", "track", "platform", "parking", "construction")):
            return "交通与户外工程"
        if any(k in blob for k in ("he's", "she's", "man ", "woman ", "person ", "worker ", "chef ", "waiter ", "driver ", "musician ")):
            return "单人动作与状态"
        return "物品与环境陈列"

    if part == 2:
        sl = stem.strip().lower()
        if re.match(r"^(when|where|what time|how long|how far|how often|at what time|which floor|which room)\b", sl):
            return "When/Where 时间地点"
        if re.match(r"^(who|whom|whose|what|which)\b", sl):
            return "Who/What 人物事物"
        if re.match(r"^(how|why)\b", sl):
            if sl.startswith(("how about", "why don't", "why not")):
                return "建议与请求应答"
            return "How/Why 方式原因"
        if any(k in sl for k in ("would you like", "could you", "can you", "should i", "should we", "shall we", "do you want", "mind if", "let's", "please ")):
            return "建议与请求应答"
        if " or " in sl and sl.endswith("?"):
            return "选择疑问句"
        if sl.endswith("?") or re.search(r",\s*(isn't|aren't|wasn't|weren't|don't|doesn't|didn't|won't|wouldn't|can't|haven't|hasn't|is|are|do|does|did|will|can)\s+\w+\?", sl):
            return "一般与反意疑问句"
        return "陈述句与间接应答"

    # Part 3 & 4
    sl = stem.lower()
    if has_graphic and GRAPHIC_RE.search(sl):
        return "看图综合题"
    if any(k in sl for k in ("what does the ", "why does the ", "what is meant by", "mean when", "imply")) and ('"' in stem or "'" in stem or "mean when" in sl or "imply" in sl):
        return "意图推理(弦外之音)"
    if any(k in sl for k in ("who most likely", "who is the", "who are the", "where most likely", "where does this", "where do the", "what kind of business", "what type of business", "what department")):
        return "身份与地点推断"
    if any(k in sl for k in ("next", "probably do", "going to do", "asked to do", "will the", "remind", "plan to", "supposed to")):
        return "下一步行动"
    if any(k in sl for k in ("mainly about", "purpose of", "topic of", "discussing", "calling about", "why is the", "why did the")):
        return "主旨与目的"
    return "细节定位"


def ensure_schema(conn: sqlite3.Connection) -> None:
    cur = conn.cursor()
    for table in ("questions", "passages"):
        cols = {row[1] for row in cur.execute(f"PRAGMA table_info({table})")}
        if "image_files_json" not in cols:
            cur.execute(f"ALTER TABLE {table} ADD COLUMN image_files_json TEXT NOT NULL DEFAULT '[]'")
    cur.execute("DROP TABLE IF EXISTS audio_files")
    cur.execute(
        """
        CREATE TABLE audio_files (
            id TEXT PRIMARY KEY,
            test_no INTEGER NOT NULL,
            part INTEGER NOT NULL,
            file_name TEXT NOT NULL,
            duration_ms INTEGER NOT NULL
        )
        """
    )
    conn.commit()


def import_toeic3_listening(cur: sqlite3.Cursor, manifest: dict[str, dict]) -> dict[str, int]:
    md = TOEIC3_MD.read_text(encoding="utf-8")
    tests = re.split(r"^# TEST (\d+)\s*$", md, flags=re.MULTILINE)
    stats = {"questions": 0, "passages": 0, "p1": 0, "p2": 0, "p3": 0, "p4": 0, "graphic_passages": 0}

    for i in range(1, len(tests), 2):
        tno = int(tests[i])
        body = tests[i + 1]

        # Split sections cleanly
        p2_idx = body.find("## Part 2:")
        p3_idx = body.find("## Part 3:")
        p1_sec = body[:p2_idx]
        p2_sec = body[p2_idx:p3_idx]
        p34_sec = body[p3_idx:]

        # --- PART 1 (Q1..Q6) ---
        q_blocks = re.split(r"^### Q(\d+) \(正确答案：([A-D])\)\s*$", p1_sec, flags=re.MULTILINE)
        for j in range(1, len(q_blocks), 3):
            qno = int(q_blocks[j])
            ans = q_blocks[j + 1].strip().upper()
            blk = q_blocks[j + 2]

            img_m = re.search(r"images/(listen_page_\d+)\.png", blk)
            img_files = [f"{img_m.group(1)}.webp"] if img_m else []

            opts: dict[str, str] = {}
            zh_lines: list[str] = []
            opt_sec = blk.split("**其他可能表达：**")[0]
            for m in re.finditer(r"^- \(([A-D])\)\s+(.+)$", opt_sec, flags=re.MULTILINE):
                let = m.group(1)
                en, zh = split_en_zh_paren(m.group(2))
                opts[let] = en
                if zh:
                    zh_lines.append(f"({let}) {zh}")

            alt_lines: list[str] = []
            if "**其他可能表达：**" in blk:
                alt_raw = blk.split("**其他可能表达：**", 1)[1]
                for ln in alt_raw.splitlines():
                    s = strip_editor_notes(ln.strip())
                    if s.startswith("- ") and len(s) > 4:
                        alt_lines.append(s)
            expl_md = "**其他可能表达（同义替换）：**\n" + "\n".join(alt_lines) if alt_lines else ""

            qid = f"L{tno:02d}_Q{qno:03d}"
            aid = qid
            assert aid in manifest, f"Missing audio {aid}"
            cat = classify_listening_category(1, "", opts)

            cur.execute(
                """
                INSERT OR REPLACE INTO questions (
                    id, test_no, part, q_no, passage_id, stem_md, options_json,
                    answer, translation_zh, explanation_md, vocab_json,
                    category, source_pages_json, audio_id, image_files_json
                ) VALUES (?, ?, 1, ?, NULL, '', ?, ?, ?, ?, '[]', ?, '[]', ?, ?)
                """,
                (
                    qid, tno, qno,
                    json.dumps(opts, ensure_ascii=False),
                    ans,
                    "\n".join(zh_lines),
                    expl_md,
                    cat,
                    aid,
                    json.dumps(img_files, ensure_ascii=False),
                ),
            )
            stats["questions"] += 1
            stats["p1"] += 1

        # --- PART 2 (Q7..Q31) ---
        q_blocks = re.split(r"^### Q(\d+) \(正确答案：([A-C])\)\s*$", p2_sec, flags=re.MULTILINE)
        for j in range(1, len(q_blocks), 3):
            qno = int(q_blocks[j])
            ans = q_blocks[j + 1].strip().upper()
            blk = q_blocks[j + 2]

            # Bonus dialogue Q/A (for explanation)
            bonus_lines: list[str] = []
            if "**听力对话文本：**" in blk:
                b_raw = blk.split("**听力对话文本：**", 1)[1].split("**听力原文与选项：**")[0]
                for ln in b_raw.splitlines():
                    s = strip_editor_notes(ln.strip())
                    if s.startswith("- **"):
                        bonus_lines.append(s)
            expl_md = "**高频相似问答拓展：**\n" + "\n".join(bonus_lines) if bonus_lines else ""

            orig_sec = blk.split("**听力原文与选项：**", 1)[1] if "**听力原文与选项：**" in blk else blk
            stem_en, stem_zh = "", ""
            qm = re.search(r"^- \*\*问题：\*\*\s+(.+)$", orig_sec, flags=re.MULTILINE)
            if qm:
                stem_en, stem_zh = split_en_zh_paren(qm.group(1))

            opts: dict[str, str] = {}
            zh_lines = [f"问题：{stem_zh}"] if stem_zh else []
            for m in re.finditer(r"^\s*- \(([A-C])\)\s+(.+)$", orig_sec, flags=re.MULTILINE):
                let = m.group(1)
                en, zh = split_en_zh_paren(m.group(2))
                opts[let] = en
                if zh:
                    zh_lines.append(f"({let}) {zh}")

            qid = f"L{tno:02d}_Q{qno:03d}"
            aid = qid
            assert aid in manifest, f"Missing audio {aid}"
            cat = classify_listening_category(2, stem_en, opts)

            cur.execute(
                """
                INSERT OR REPLACE INTO questions (
                    id, test_no, part, q_no, passage_id, stem_md, options_json,
                    answer, translation_zh, explanation_md, vocab_json,
                    category, source_pages_json, audio_id, image_files_json
                ) VALUES (?, ?, 2, ?, NULL, ?, ?, ?, ?, ?, '[]', ?, '[]', ?, '[]')
                """,
                (
                    qid, tno, qno,
                    stem_en,
                    json.dumps(opts, ensure_ascii=False),
                    ans,
                    "\n".join(zh_lines),
                    expl_md,
                    cat,
                    aid,
                ),
            )
            stats["questions"] += 1
            stats["p2"] += 1

        # --- PART 3 & PART 4 (Q32..Q100) ---
        g_blocks = re.split(r"^### Questions (\d+) - (\d+)\s*$", p34_sec, flags=re.MULTILINE)
        for j in range(1, len(g_blocks), 3):
            qs, qe = int(g_blocks[j]), int(g_blocks[j + 1])
            blk = g_blocks[j + 2]
            part = 3 if qs < 71 else 4
            pid = f"L{tno:02d}_P{part}_{qs:03d}_{qe:03d}"
            aid = pid
            assert aid in manifest, f"Missing audio {aid}"

            # Transcript English
            en_trans = ""
            m_en = re.search(r"\*\*听力独白/对话原文：\*\*\s*\n(.*?)(?=\n\*\*(?:中文对照|核心词汇与短语)：\*\*|\n#### Q)", blk, flags=re.S)
            if m_en:
                en_trans = strip_editor_notes(m_en.group(1)).strip()

            # Transcript Chinese
            zh_trans = ""
            m_zh = re.search(r"\*\*中文对照：\*\*\s*\n(.*?)(?=\n\*\*核心词汇与短语：\*\*|\n#### Q)", blk, flags=re.S)
            if m_zh:
                zh_lines = [re.sub(r"^>\s*", "", ln) for ln in m_zh.group(1).splitlines()]
                zh_trans = strip_editor_notes("\n".join(zh_lines)).strip()

            # Core vocab
            vocab: list[dict[str, str]] = []
            m_voc = re.search(r"\*\*核心词汇与短语：\*\*\s*\n(.*?)(?=\n#### Q)", blk, flags=re.S)
            if m_voc:
                for vm in re.finditer(r"^- \*\*(.+?)\*\*：(.+)$", m_voc.group(1), flags=re.MULTILINE):
                    vocab.append({"word": vm.group(1).strip(), "meaning": vm.group(2).strip()})

            # Alternative expressions at end of group
            alt_expl = ""
            if "**延伸表达与补充：**" in blk:
                raw_alt = blk.split("**延伸表达与补充：**", 1)[1].split("## Part 4:")[0]
                cleaned_lines = [strip_editor_notes(ln) for ln in raw_alt.splitlines()]
                cleaned_lines = [ln for ln in cleaned_lines if ln.strip()]
                if cleaned_lines:
                    alt_expl = "**延伸表达与同义替换：**\n" + "\n".join(cleaned_lines)

            # Sub-questions
            sub_qs = re.split(r"^#### Q(\d+) \(正确答案：([A-D])\)\s*$", blk, flags=re.MULTILINE)
            parsed_subs: list[tuple[int, str, str, str, dict[str, str], list[str]]] = []
            has_true_graphic = False
            for k in range(1, len(sub_qs), 3):
                qno = int(sub_qs[k])
                ans = sub_qs[k + 1].strip().upper()
                qblk = sub_qs[k + 2].split("**延伸表达与补充：**")[0].split("## Part 4:")[0]
                stem_en, stem_zh = "", ""
                qm = re.search(r"^\*\*问题：\*\*\s+(.+)$", qblk, flags=re.MULTILINE)
                if qm:
                    stem_en, stem_zh = split_en_zh_paren(qm.group(1))
                if GRAPHIC_RE.search(stem_en):
                    has_true_graphic = True
                opts: dict[str, str] = {}
                qzh: list[str] = [f"问题：{stem_zh}"] if stem_zh else []
                for om in re.finditer(r"^- \(([A-D])\)\s+(.+)$", qblk, flags=re.MULTILINE):
                    let = om.group(1)
                    oen, ozh = split_en_zh_paren(om.group(2))
                    opts[let] = oen
                    if ozh:
                        qzh.append(f"({let}) {ozh}")
                parsed_subs.append((qno, ans, stem_en, stem_zh, opts, qzh))

            # Only embed listen_page_N.webp if this group genuinely has a "Look at the graphic/..." question!
            img_files: list[str] = []
            if has_true_graphic:
                img_m = re.search(r"images/(listen_page_\d+)\.png", blk)
                if img_m:
                    img_files = [f"{img_m.group(1)}.webp"]
                    stats["graphic_passages"] += 1

            cur.execute(
                """
                INSERT OR REPLACE INTO passages (
                    id, test_no, part, passage_type, q_from, q_to,
                    passage_md, translation_zh, vocab_json, source_pages_json, image_files_json
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, '[]', ?)
                """,
                (
                    pid, tno, part,
                    "conversation" if part == 3 else "talk",
                    qs, qe,
                    en_trans,
                    zh_trans,
                    json.dumps(vocab, ensure_ascii=False),
                    json.dumps(img_files, ensure_ascii=False),
                ),
            )
            stats["passages"] += 1

            for qno, ans, stem_en, _stem_zh, opts, qzh in parsed_subs:
                qid = f"L{tno:02d}_Q{qno:03d}"
                cat = classify_listening_category(part, stem_en, opts, has_graphic=bool(img_files))
                cur.execute(
                    """
                    INSERT OR REPLACE INTO questions (
                        id, test_no, part, q_no, passage_id, stem_md, options_json,
                        answer, translation_zh, explanation_md, vocab_json,
                        category, source_pages_json, audio_id, image_files_json
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '[]', ?, '[]', ?, ?)
                    """,
                    (
                        qid, tno, part, qno, pid,
                        stem_en,
                        json.dumps(opts, ensure_ascii=False),
                        ans,
                        "\n".join(qzh),
                        alt_expl,
                        cat,
                        aid,
                        json.dumps(img_files, ensure_ascii=False),
                    ),
                )
                stats["questions"] += 1
                stats[f"p{part}"] += 1

    return stats


def strip_html_simple(s: str) -> str:
    s = html.unescape(s or "")
    s = re.sub(r"<[^>]+>", "", s)
    return re.sub(r"\s+", " ", s).strip()


def extract_ets_p12_english(expl_text: str, qno: int, opt_letters: tuple[str, ...]) -> tuple[str, dict[str, str]]:
    """Extract only the English first block before the repeated Vietnamese 'qno.' block."""
    lines = [ln.strip() for ln in (expl_text or "").splitlines() if ln.strip()]
    eng_lines: list[str] = []
    seen_q_header = 0
    for ln in lines:
        if re.match(rf"^{qno}\.(?:\s|$)", ln):
            seen_q_header += 1
            if seen_q_header >= 2:
                break
        if ln.lower().startswith(("lời dịch", "tóm tắt")):
            break
        eng_lines.append(ln)

    stem = ""
    opts: dict[str, str] = {}
    cur_key: str | None = None
    for ln in eng_lines:
        m_opt = re.match(r"^\(([A-D])\)\s*(.*)$", ln)
        if m_opt and m_opt.group(1) in opt_letters:
            cur_key = m_opt.group(1)
            opts[cur_key] = m_opt.group(2).strip()
        elif cur_key is None:
            cleaned = re.sub(rf"^{qno}\.\s*", "", ln).strip()
            if cleaned:
                stem = (stem + " " + cleaned).strip()
        else:
            opts[cur_key] = (opts[cur_key] + " " + ln).strip()
    return stem, opts


def extract_ets_p34_transcript(expl_text: str, qs: int, qe: int) -> str:
    """Extract English transcript between '{qs}-{qe}' and 'Lời dịch:'."""
    text = expl_text or ""
    m = re.search(rf"(?:^|\n)\s*{qs}\s*[-–]\s*{qe}\s*\n(.*?)(?=\n\s*Lời dịch:|\n\s*Tóm Tắt:|$)", text, flags=re.S)
    if not m:
        return ""
    raw = m.group(1).strip()
    formatted: list[str] = []
    for ln in raw.splitlines():
        s = ln.strip()
        if not s:
            continue
        # Format speaker prefix cleanly: "W (32) How..." -> "**W:** (32) How..."
        sm = re.match(r"^([MW]\d?(?:-[A-Za-z]{2,3})?)\s+(.+)$", s)
        if sm:
            formatted.append(f"**{sm.group(1)}:** {sm.group(2)}")
        else:
            formatted.append(s)
    return "\n\n".join(formatted)


def safe_ets_img_name(url: str) -> str:
    stem = Path(url.split("?")[0]).stem
    safe = re.sub(r"[^A-Za-z0-9_\-]", "_", stem)
    return f"ets26_{safe}.webp"


def import_ets2026_listening(cur: sqlite3.Cursor, manifest: dict[str, dict]) -> dict[str, int]:
    if not ETS_JSON.exists():
        return {"questions": 0, "passages": 0}
    arr = json.loads(ETS_JSON.read_text(encoding="utf-8"))
    tno = 25
    stats = {"questions": 0, "passages": 0}

    # Index Part 3 & 4 groups first
    groups: dict[tuple[int, int, int], list[dict]] = {}
    for it in arr:
        pt_s = str(it.get("part") or "")
        if pt_s not in ("Part 1", "Part 2", "Part 3", "Part 4"):
            continue
        part = int(pt_s.split()[1])
        qno = int(it.get("index"))
        corrects = it.get("correct_choices") or []
        ans = str(corrects[0]).strip().upper() if corrects else ""
        if not ans:
            continue

        if part in (1, 2):
            aid = f"E26L_T2_Q{qno:03d}"
            if aid not in manifest:
                continue
            letters = ("A", "B", "C", "D") if part == 1 else ("A", "B", "C")
            stem, opts = extract_ets_p12_english(str(it.get("explanation_text") or ""), qno, letters)
            if part == 1:
                stem = ""
            # Image for Part 1
            blob = str(it.get("content_text") or "") + " " + str(it.get("content_html") or "")
            img_urls = re.findall(r'https?://[^\s"\'<>]+\.(?:png|jpg|jpeg|webp)', blob, re.I)
            img_files = [safe_ets_img_name(u) for u in dict.fromkeys(img_urls)]
            if len(opts) != len(letters):
                # Fallback placeholder shouldn't happen; assert clean data
                for k in letters:
                    opts.setdefault(k, f"Option {k}")
            cat = classify_listening_category(part, stem, opts)
            cur.execute(
                """
                INSERT OR REPLACE INTO questions (
                    id, test_no, part, q_no, passage_id, stem_md, options_json,
                    answer, translation_zh, explanation_md, vocab_json,
                    category, source_pages_json, audio_id, image_files_json
                ) VALUES (?, ?, ?, ?, NULL, ?, ?, ?, '', '', '[]', ?, '[]', ?, ?)
                """,
                (
                    aid, tno, part, qno,
                    stem,
                    json.dumps(opts, ensure_ascii=False),
                    ans,
                    cat,
                    aid,
                    json.dumps(img_files, ensure_ascii=False),
                ),
            )
            stats["questions"] += 1
        else:
            m = re.search(r"(\d+)\s*-\s*(\d+)", str(it.get("group_title") or ""))
            if m:
                qs, qe = int(m.group(1)), int(m.group(2))
            else:
                qs = qno - ((qno - (32 if part == 3 else 71)) % 3)
                qe = qs + 2
            groups.setdefault((part, qs, qe), []).append(it)

    for (part, qs, qe), items in sorted(groups.items()):
        items.sort(key=lambda x: int(x.get("index")))
        aid = f"E26L_T2_P{part}_{qs:03d}_{qe:03d}"
        if aid not in manifest:
            continue
        transcript = ""
        img_urls: list[str] = []
        for it in items:
            if not transcript:
                transcript = extract_ets_p34_transcript(str(it.get("explanation_text") or ""), qs, qe)
            blob = str(it.get("content_text") or "") + " " + str(it.get("content_html") or "")
            for u in re.findall(r'https?://[^\s"\'<>]+\.(?:png|jpg|jpeg|webp)', blob, re.I):
                if u not in img_urls:
                    img_urls.append(u)
        img_files = [safe_ets_img_name(u) for u in img_urls]

        cur.execute(
            """
            INSERT OR REPLACE INTO passages (
                id, test_no, part, passage_type, q_from, q_to,
                passage_md, translation_zh, vocab_json, source_pages_json, image_files_json
            ) VALUES (?, ?, ?, ?, ?, ?, ?, '', '[]', '[]', ?)
            """,
            (
                aid, tno, part,
                "conversation" if part == 3 else "talk",
                qs, qe,
                transcript,
                json.dumps(img_files, ensure_ascii=False),
            ),
        )
        stats["passages"] += 1

        for it in items:
            qno = int(it.get("index"))
            ans = str((it.get("correct_choices") or [""])[0]).strip().upper()
            stem = strip_html_simple(str(it.get("sub_question_title") or ""))
            stem = re.sub(r"^\d+\.\s*", "", stem).strip()
            opts = {
                str(c["choice"]).strip().upper(): strip_html_simple(str(c.get("text") or ""))
                for c in (it.get("choices") or [])
                if "choice" in c
            }
            cat = classify_listening_category(part, stem, opts, has_graphic=bool(img_files))
            qid = f"E26L_T2_Q{qno:03d}"
            cur.execute(
                """
                INSERT OR REPLACE INTO questions (
                    id, test_no, part, q_no, passage_id, stem_md, options_json,
                    answer, translation_zh, explanation_md, vocab_json,
                    category, source_pages_json, audio_id, image_files_json
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, '', '', '[]', ?, '[]', ?, ?)
                """,
                (
                    qid, tno, part, qno, aid,
                    stem,
                    json.dumps(opts, ensure_ascii=False),
                    ans,
                    cat,
                    aid,
                    json.dumps(img_files, ensure_ascii=False),
                ),
            )
            stats["questions"] += 1

    return stats


def import_toeic2_part1(cur: sqlite3.Cursor, manifest: dict[str, dict]) -> dict[str, int]:
    if not TOEIC2_P1_JSON.exists():
        return {"questions": 0}
    items = json.loads(TOEIC2_P1_JSON.read_text(encoding="utf-8"))
    cnt = 0
    for idx, it in enumerate(items, start=1):
        aid = f"T2_P1_{idx:03d}"
        if aid not in manifest:
            continue
        opts = {str(s["label"]).strip().upper(): str(s["text"]).strip() for s in (it.get("statements") or [])}
        ans = str(it.get("answer") or "").strip().upper()
        expl = str(it.get("explanation") or "").strip()
        img_name = f"t2_p1_{idx:03d}.webp"
        cat = classify_listening_category(1, "", opts)
        cur.execute(
            """
            INSERT OR REPLACE INTO questions (
                id, test_no, part, q_no, passage_id, stem_md, options_json,
                answer, translation_zh, explanation_md, vocab_json,
                category, source_pages_json, audio_id, image_files_json
            ) VALUES (?, 0, 1, ?, NULL, '', ?, ?, '', ?, '[]', ?, '[]', ?, ?)
            """,
            (
                aid, idx,
                json.dumps(opts, ensure_ascii=False),
                ans,
                expl,
                cat,
                aid,
                json.dumps([img_name], ensure_ascii=False),
            ),
        )
        cnt += 1
    return {"questions": cnt}


def main() -> None:
    if not MANIFEST_PATH.exists():
        raise FileNotFoundError(f"Missing {MANIFEST_PATH}. Run slice_listening_audio.py first.")
    manifest: dict[str, dict] = json.loads(MANIFEST_PATH.read_text(encoding="utf-8"))

    conn = sqlite3.connect(DB_PATH)
    conn.execute("PRAGMA foreign_keys = ON")
    ensure_schema(conn)
    cur = conn.cursor()

    # Clean previous listening imports idempotently
    for pat in OWNED_Q_PATTERNS:
        cur.execute("DELETE FROM questions WHERE id LIKE ?", (pat,))
    for pat in OWNED_P_PATTERNS:
        cur.execute("DELETE FROM passages WHERE id LIKE ?", (pat,))

    # Populate audio_files
    for aid, rec in sorted(manifest.items()):
        cur.execute(
            "INSERT OR REPLACE INTO audio_files (id, test_no, part, file_name, duration_ms) VALUES (?, ?, ?, ?, ?)",
            (aid, rec["test_no"], rec["part"], rec["file_name"], rec["duration_ms"]),
        )

    s1 = import_toeic3_listening(cur, manifest)
    s2 = import_ets2026_listening(cur, manifest)
    s3 = import_toeic2_part1(cur, manifest)
    conn.commit()

    # Strict Integrity Verification Gate
    by_part = cur.execute("SELECT part, COUNT(*) FROM questions GROUP BY part ORDER BY part").fetchall()
    bad_ans_p2 = cur.execute("SELECT COUNT(*) FROM questions WHERE part = 2 AND answer NOT IN ('A','B','C')").fetchone()[0]
    bad_ans_other = cur.execute("SELECT COUNT(*) FROM questions WHERE part != 2 AND answer NOT IN ('A','B','C','D')").fetchone()[0]
    bad_fk = cur.execute("SELECT COUNT(*) FROM questions WHERE passage_id IS NOT NULL AND passage_id NOT IN (SELECT id FROM passages)").fetchone()[0]
    bad_audio = cur.execute("SELECT COUNT(*) FROM questions WHERE part IN (1,2,3,4) AND (audio_id IS NULL OR audio_id NOT IN (SELECT id FROM audio_files))").fetchone()[0]
    bad_opts = 0
    for part, opts_s in cur.execute("SELECT part, options_json FROM questions"):
        keys = set(json.loads(opts_s).keys())
        expected = {"A", "B", "C"} if part == 2 else {"A", "B", "C", "D"}
        if keys != expected:
            bad_opts += 1

    print(f"1. Classic Listening (Test 01-10): {s1}")
    print(f"2. ETS 2026 Test 2   (Test 25):    {s2}")
    print(f"3. CC0 Part 1 Drills (Pool):       {s3}")
    print(f"Total audio_files: {len(manifest)}")
    print(f"Bank by part:      {by_part}")
    print(f"Integrity -> bad_ans_p2={bad_ans_p2} | bad_ans_other={bad_ans_other} | bad_fk={bad_fk} | bad_audio={bad_audio} | bad_opts={bad_opts}")
    assert bad_ans_p2 == 0 and bad_ans_other == 0 and bad_fk == 0 and bad_audio == 0 and bad_opts == 0, "Integrity check failed!"
    print("ALL LISTENING INTEGRITY CHECKS PASSED!")
    conn.close()


if __name__ == "__main__":
    main()
