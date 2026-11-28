"""
T1 Data Pipeline: Parse `02_阅读1000题逐题解析索引.md` into `resources/bank.db`
and assemble `resources/images/` + `resources/guides/`.

Usage:
    uv run scripts/pipeline/build_bank.py
"""

from __future__ import annotations

import json
import re
import shutil
import sqlite3
import sys
from dataclasses import dataclass, field
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parents[2]
SRC_DIR = ROOT / "assets" / "toeic3" / "TOEIC_精读解析包"
SRC_MD = SRC_DIR / "02_阅读1000题逐题解析索引.md"
SRC_IMAGES = SRC_DIR / "images"

OUT_RES = ROOT / "resources"
OUT_DB = OUT_RES / "bank.db"
OUT_IMAGES = OUT_RES / "images"
OUT_GUIDES = OUT_RES / "guides"
CACHE_CATEGORIES = ROOT / "scripts" / "pipeline" / "cache" / "categories.json"
REPORT_PATH = ROOT / "scripts" / "pipeline" / "build_report.json"

GUIDE_FILES = [
    ("05_阅读真题场景与核心题型专题总结.md", "阅读真题场景与核心题型总结"),
    ("06_TOEIC难点词汇短语搭配语法总结.md", "难点词汇、短语搭配与语法总结"),
    ("07_TOEIC各部分易错点与阅读技巧总结.md", "各部分易错点与阅读技巧总结"),
]

# Closed category taxonomy (matches architecture v1.1)
PART56_CATEGORIES = {
    "词性辨析",
    "动词时态与语态",
    "非谓语动词",
    "介词与固定搭配",
    "连词与从句",
    "代词与限定词",
    "比较级与修饰",
    "词汇语义辨析",
    "篇章句意衔接",
    "句子插入",
}

PART7_CATEGORIES = {
    "主旨与目的",
    "细节定位",
    "排除题(NOT/TRUE)",
    "推理与暗示",
    "同义替换词汇",
    "句子插入",
    "跨文档综合推理",
}


@dataclass
class LineRec:
    page: int
    text: str


@dataclass
class ParsedPassage:
    id: str
    test_no: int
    part: int
    passage_type: str
    q_from: int
    q_to: int
    passage_md: str
    translation_zh: str = ""
    vocab: list[dict[str, str]] = field(default_factory=list)
    source_pages: list[int] = field(default_factory=list)


@dataclass
class ParsedQuestion:
    id: str
    test_no: int
    part: int
    q_no: int
    passage_id: str | None
    stem_md: str
    options: dict[str, str]
    answer: str = ""
    translation_zh: str = ""
    explanation_md: str = ""
    vocab: list[dict[str, str]] = field(default_factory=list)
    category: str = ""
    source_pages: list[int] = field(default_factory=list)


def extract_pages(md_text: str) -> dict[int, list[str]]:
    """Extract PDF page -> cleaned lines from ```text blocks."""
    pages: dict[int, list[str]] = {}
    # Split on ## PDF 第 N 页
    parts = re.split(r"^## PDF 第 (\d+) 页\s*$", md_text, flags=re.MULTILINE)
    for i in range(1, len(parts), 2):
        page_no = int(parts[i])
        body = parts[i + 1]
        m = re.search(r"```text\r?\n(.*?)\r?\n```", body, flags=re.DOTALL)
        if not m:
            pages[page_no] = []
            continue
        raw_lines = m.group(1).splitlines()
        # Strip trailing printed book page number (3-4 digit pure number)
        while raw_lines and not raw_lines[-1].strip():
            raw_lines.pop()
        if raw_lines and re.fullmatch(r"\d{3,4}", raw_lines[-1].strip()):
            raw_lines.pop()
        pages[page_no] = raw_lines
    return pages


def clean_zh_text(text: str) -> str:
    """Fix PDF line-wrap artifacts inside Chinese prose."""
    lines = [ln.strip() for ln in text.splitlines() if ln.strip()]
    if not lines:
        return ""
    out = lines[0]
    for ln in lines[1:]:
        # Join Chinese characters / punctuation without spurious spaces
        if re.search(r"[\u4e00-\u9fff，。；：、！？（）《》“”]$", out) or re.match(
            r"^[\u4e00-\u9fff，。；：、！？（）《》“”]", ln
        ):
            out += ln
        else:
            out += " " + ln
    return re.sub(r"\s{2,}", " ", out).strip()


def clean_en_text(lines: list[str]) -> str:
    """Normalize English stem/option line wraps while preserving meaningful breaks."""
    cleaned = [ln.strip() for ln in lines if ln.strip()]
    if not cleaned:
        return ""
    text = " ".join(cleaned)
    text = re.sub(r"\s{2,}", " ", text)
    text = re.sub(r"\s+([,.;:?!])", r"\1", text)
    return text.strip()


def parse_vocab_block(lines: list[str]) -> list[dict[str, str]]:
    """Parse ▼ Vocabulary Check lines into [{word, meaning}]."""
    items: list[dict[str, str]] = []
    cur_word = ""
    cur_meaning: list[str] = []

    def flush() -> None:
        nonlocal cur_word, cur_meaning
        if cur_word and cur_meaning:
            meaning = clean_zh_text("\n".join(cur_meaning))
            items.append({"word": cur_word.strip(), "meaning": meaning})
        cur_word = ""
        cur_meaning = []

    for raw in lines:
        s = raw.strip()
        if not s:
            continue
        # Detect English headword line: mostly ASCII letters/spaces/hyphens/apostrophes/tilde
        has_zh = bool(re.search(r"[\u4e00-\u9fff]", s))
        is_en_head = (not has_zh) and bool(re.search(r"[A-Za-z]", s)) and len(s) <= 45
        if is_en_head:
            if cur_word and cur_meaning:
                flush()
                cur_word = s
            elif cur_word and not cur_meaning:
                cur_word = (cur_word + " " + s).strip()
            else:
                cur_word = s
        else:
            if cur_word:
                cur_meaning.append(s)
    flush()
    return items


def parse_options_from_text(text: str) -> tuple[str, dict[str, str]]:
    """Split a question body into (stem, {'A':..., 'B':..., 'C':..., 'D':...})."""
    # Normalize inline/multiline options (A) ... (B) ... (C) ... (D) ...
    # Match (A), (B), (C), (D) sequentially
    m_a = re.search(r"(?:^|\s)\(A\)\s*", text)
    if not m_a:
        return clean_en_text(text.splitlines()), {}
    stem = clean_en_text(text[: m_a.start()].splitlines())
    rest = text[m_a.start() :]
    m = re.search(
        r"\(A\)\s*(.*?)\s*\(B\)\s*(.*?)\s*\(C\)\s*(.*?)\s*\(D\)\s*(.*)",
        rest,
        flags=re.DOTALL,
    )
    if not m:
        return stem, {}
    opts = {
        "A": clean_en_text(m.group(1).splitlines()),
        "B": clean_en_text(m.group(2).splitlines()),
        "C": clean_en_text(m.group(3).splitlines()),
        "D": clean_en_text(m.group(4).splitlines()),
    }
    return stem, opts


def find_booklet_split(pages: dict[int, list[str]]) -> int:
    """Find the PDF page where 答案册 begins."""
    for p in sorted(pages):
        for ln in pages[p][:5]:
            if ln.strip() == "答案册":
                return p
    raise RuntimeError("Could not locate 答案册 start page")


def split_question_booklet_tests(pages: dict[int, list[str]], ans_start: int) -> dict[int, list[LineRec]]:
    """Split PDF pages 15..ans_start-1 into Test 01..Test 10 LineRec streams."""
    tests: dict[int, list[LineRec]] = {}
    cur_test: int | None = None
    for p in range(15, ans_start):
        for raw in pages.get(p, []):
            m = re.fullmatch(r"Test\s+0?(\d{1,2})", raw.strip())
            if m:
                tno = int(m.group(1))
                if 1 <= tno <= 10:
                    cur_test = tno
                    tests.setdefault(cur_test, [])
                    continue
            if cur_test is not None:
                tests[cur_test].append(LineRec(page=p, text=raw))
    return tests


def infer_passage_type(refer_line: str, q_count: int) -> str:
    low = refer_line.lower()
    if q_count >= 5:
        if low.count(" and ") >= 1 and "," in low:
            return "triple"
        if " and " in low or "e-mails" in low or "letters" in low:
            return "double"
    for key in ["text message", "chat", "e-mail", "email", "letter", "memo", "article", "advertisement", "notice", "announcement", "form", "schedule", "invoice", "web", "review", "brochure", "press release"]:
        if key in low:
            return key
    return "passage"


def normalize_stream_for_questions(recs: list[LineRec]) -> list[LineRec]:
    """Merge broken markers like '127\\n.' or 'Questions 149-\\n151' cleanly."""
    merged: list[LineRec] = []
    i = 0
    n = len(recs)
    while i < n:
        s = recs[i].text.strip()
        # Case 1: bare 3-digit question number followed by '.' on next line
        if re.fullmatch(r"1\d\d|200", s) and i + 1 < n and recs[i + 1].text.strip().startswith("."):
            rest = recs[i + 1].text.strip()[1:].strip()
            merged.append(LineRec(recs[i].page, f"{s}. {rest}".strip()))
            i += 2
            continue
        # Case 2: 'Questions 149-' followed by '151' on next line
        if re.fullmatch(r"Questions\s+\d+\s*-", s) and i + 1 < n and re.match(r"^\d+", recs[i + 1].text.strip()):
            merged.append(LineRec(recs[i].page, s + recs[i + 1].text.strip()))
            i += 2
            continue
        merged.append(recs[i])
        i += 1
    return merged


def parse_question_booklet_test(test_no: int, raw_recs: list[LineRec]) -> tuple[list[ParsedPassage], dict[int, ParsedQuestion]]:
    """Parse one Test's question booklet into passages (Part 6/7) and questions (101..200)."""
    recs = normalize_stream_for_questions(raw_recs)
    questions: dict[int, ParsedQuestion] = {}
    passages: list[ParsedPassage] = []

    # Locate Part 5 start (question 101), Part 6 start (Questions 131...), Part 7 start
    # Helper: find exact line index of question `q` (101..200) starting at or after start_idx
    def find_q_line(q: int, start_idx: int, end_idx: int) -> int | None:
        pat = re.compile(rf"^{q}\.(?:\s|$)")
        for idx in range(start_idx, end_idx):
            if pat.match(recs[idx].text.strip()):
                return idx
        # Fallback: bare number `q` on its own line followed by stem or (A)
        pat_bare = re.compile(rf"^{q}$")
        for idx in range(start_idx, end_idx):
            if pat_bare.match(recs[idx].text.strip()):
                if idx + 1 < end_idx:
                    nxt = recs[idx + 1].text.strip()
                    if nxt.startswith("(A)") or re.match(r"^[A-Z“\"\-—]", nxt):
                        return idx
        return None

    # Find Part 6 Directions or Questions 131
    p6_header_idx = None
    for idx, r in enumerate(recs):
        if re.match(r"^Questions\s+131\s*-\s*\d+", r.text.strip()):
            p6_header_idx = idx
            break
    if p6_header_idx is None:
        raise RuntimeError(f"Test {test_no}: cannot find Questions 131")

    # Find Part 6 "Part\n6" boundary before p6_header_idx to trim Q130 cleanly
    p5_end_idx = p6_header_idx
    for idx in range(max(0, p6_header_idx - 25), p6_header_idx):
        s = recs[idx].text.strip()
        if s == "Part" or re.fullmatch(r"Part\s*6", s) or s.startswith("Directions:"):
            p5_end_idx = idx
            break

    # --- Parse Part 5 (101..130) ---
    p5_positions: list[tuple[int, int]] = []
    cursor = 0
    for q in range(101, 131):
        pos = find_q_line(q, cursor, p5_end_idx)
        if pos is None:
            raise RuntimeError(f"Test {test_no}: missing Part 5 Q{q}")
        p5_positions.append((q, pos))
        cursor = pos + 1

    for idx_i, (q, start_pos) in enumerate(p5_positions):
        end_pos = p5_positions[idx_i + 1][1] if idx_i + 1 < len(p5_positions) else p5_end_idx
        chunk = recs[start_pos:end_pos]
        pages_used = sorted({r.page for r in chunk})
        first_line = re.sub(rf"^{q}\.?\s*", "", chunk[0].text.strip())
        body = "\n".join([first_line] + [r.text for r in chunk[1:]])
        stem, opts = parse_options_from_text(body)
        questions[q] = ParsedQuestion(
            id=f"R{test_no:02d}_Q{q}",
            test_no=test_no,
            part=5,
            q_no=q,
            passage_id=None,
            stem_md=stem,
            options=opts,
            source_pages=pages_used,
        )

    # --- Parse Part 6 & Part 7 passages (131..200) ---
    q_headers: list[tuple[int, int, int]] = []  # (line_idx, q_from, q_to)
    for idx in range(p6_header_idx, len(recs)):
        m = re.match(r"^Questions\s+(\d{3})\s*-\s*(\d{3})\b", recs[idx].text.strip())
        if m:
            qf, qt = int(m.group(1)), int(m.group(2))
            if 131 <= qf <= 200:
                q_headers.append((idx, qf, qt))

    # Fix known book typos (e.g., Test 04 "Questions 131-144" followed by "Questions 135-138")
    fixed_headers: list[tuple[int, int, int]] = []
    for i, (line_idx, qf, qt) in enumerate(q_headers):
        if i + 1 < len(q_headers):
            next_qf = q_headers[i + 1][1]
            if qt >= next_qf:
                qt = next_qf - 1
        else:
            qt = 200
        fixed_headers.append((line_idx, qf, qt))

    for i, (h_idx, qf, qt) in enumerate(fixed_headers):
        part = 6 if qf <= 146 else 7
        next_h_idx = fixed_headers[i + 1][0] if i + 1 < len(fixed_headers) else len(recs)
        # Trim trailing Part 7 Directions from the last Part 6 passage (143-146)
        block_end = next_h_idx
        if part == 6 and qt == 146:
            for k in range(max(h_idx, next_h_idx - 25), next_h_idx):
                s = recs[k].text.strip()
                if s == "Part" or re.fullmatch(r"Part\s*7", s) or s.startswith("Directions:"):
                    block_end = k
                    break

        # Find questions qf..qt inside [h_idx+1, block_end)
        q_pos: list[tuple[int, int]] = []
        q_cur = h_idx + 1
        for q in range(qf, qt + 1):
            pos = find_q_line(q, q_cur, block_end)
            if pos is None:
                raise RuntimeError(f"Test {test_no}: missing Part {part} Q{q} in block {qf}-{qt}")
            q_pos.append((q, pos))
            q_cur = pos + 1

        first_q_idx = q_pos[0][1]
        # Extract refer line & passage text
        header_lines = recs[h_idx:first_q_idx]
        refer_line = header_lines[0].text.strip()
        passage_start = 1
        if len(header_lines) > 1 and header_lines[1].text.strip().lower().startswith("refer to"):
            refer_line = refer_line + " " + header_lines[1].text.strip()
            passage_start = 2
            # Sometimes "refer to ..." wraps onto a 3rd line ending with "."
            if (
                not refer_line.endswith(".")
                and len(header_lines) > 2
                and len(header_lines[2].text.strip()) < 60
                and header_lines[2].text.strip().endswith(".")
            ):
                refer_line = refer_line + " " + header_lines[2].text.strip()
                passage_start = 3

        passage_recs = header_lines[passage_start:]
        passage_lines = [r.text.rstrip() for r in passage_recs]
        passage_md = "\n".join(passage_lines).strip()
        passage_pages = sorted({r.page for r in recs[h_idx:block_end]})
        pid = f"R{test_no:02d}_P{part}_{qf}_{qt}"
        passages.append(
            ParsedPassage(
                id=pid,
                test_no=test_no,
                part=part,
                passage_type=infer_passage_type(refer_line, qt - qf + 1),
                q_from=qf,
                q_to=qt,
                passage_md=passage_md,
                source_pages=passage_pages,
            )
        )

        for idx_j, (q, start_pos) in enumerate(q_pos):
            end_pos = q_pos[idx_j + 1][1] if idx_j + 1 < len(q_pos) else block_end
            chunk = recs[start_pos:end_pos]
            q_pages = sorted({r.page for r in chunk})
            first_line = re.sub(rf"^{q}\.?\s*", "", chunk[0].text.strip())
            body = "\n".join([first_line] + [r.text for r in chunk[1:]])
            stem, opts = parse_options_from_text(body)
            questions[q] = ParsedQuestion(
                id=f"R{test_no:02d}_Q{q}",
                test_no=test_no,
                part=part,
                q_no=q,
                passage_id=pid,
                stem_md=stem,
                options=opts,
                source_pages=q_pages,
            )

    return passages, questions


def split_answer_booklet_tests(pages: dict[int, list[str]], ans_start: int) -> dict[int, list[LineRec]]:
    """Split PDF pages ans_start..end into Test 01..Test 10 streams.
    Note: Some tests have a trailing footer 'Test XX' at the very end; only start a new test
    when `101. (` appears within the next 10 lines.
    """
    all_recs: list[LineRec] = []
    for p in range(ans_start, max(pages) + 1):
        for raw in pages.get(p, []):
            all_recs.append(LineRec(page=p, text=raw))

    starts: list[tuple[int, int]] = []  # (idx, test_no)
    for idx, r in enumerate(all_recs):
        m = re.fullmatch(r"Test\s+0?(\d{1,2})", r.text.strip())
        if m:
            tno = int(m.group(1))
            if idx + 1 < len(all_recs) and re.search(r"\b101\.\s*\([A-D]\)", all_recs[idx + 1].text):
                starts.append((idx, tno))

    tests: dict[int, list[LineRec]] = {}
    for i, (s_idx, tno) in enumerate(starts):
        e_idx = starts[i + 1][0] if i + 1 < len(starts) else len(all_recs)
        tests[tno] = all_recs[s_idx:e_idx]
    return tests


def parse_answer_booklet_test(
    test_no: int,
    raw_recs: list[LineRec],
    passages: list[ParsedPassage],
    questions: dict[int, ParsedQuestion],
) -> None:
    """Enrich passages & questions with authoritative answer key, translations, explanations, vocab."""
    recs = normalize_stream_for_questions(raw_recs)
    # 1. Extract 100-question answer key table from top ~60 lines
    key_lines: list[str] = []
    key_end_idx = 0
    for idx, r in enumerate(recs[:80]):
        key_lines.append(r.text)
        if re.search(r"\b200\.\s*\([A-D]\)", r.text):
            key_end_idx = idx + 1
            break
    key_text = " ".join(key_lines)
    ans_map: dict[int, str] = {}
    for m in re.finditer(r"\b(1\d\d|200)\.\s*\(([A-D])\)", key_text):
        ans_map[int(m.group(1))] = m.group(2)

    if len(ans_map) != 100:
        raise RuntimeError(f"Test {test_no}: answer key parsed {len(ans_map)}/100 answers")
    for q in range(101, 201):
        questions[q].answer = ans_map[q]

    # Locate Questions 131 in answer booklet
    p6_idx = None
    for idx in range(key_end_idx, len(recs)):
        if re.match(r"^Questions\s+131\s*-\s*\d+", recs[idx].text.strip()):
            p6_idx = idx
            break
    if p6_idx is None:
        raise RuntimeError(f"Test {test_no}: cannot find Questions 131 in answer booklet")

    # Helper to find question header `q` (bare number or `q.` or `q <text>`) in answer booklet
    def find_ans_q(q: int, start_idx: int, end_idx: int) -> int | None:
        # Strictest: line is exactly `q` or `q.` or `q <English/option>`
        p_exact = re.compile(rf"^{q}\.?$")
        p_inline = re.compile(rf"^{q}\.?\s+(?:[\-\(A-Z“\"])")
        for idx in range(start_idx, end_idx):
            s = recs[idx].text.strip()
            if p_exact.match(s) or p_inline.match(s):
                # Avoid false match inside Chinese translation (e.g., "105\n美元")
                nxt = recs[idx + 1].text.strip() if idx + 1 < end_idx else ""
                if p_exact.match(s):
                    if re.match(r"^(?:[A-Za-z\-“\"\(]|$)", nxt) or not re.search(r"[\u4e00-\u9fff]", nxt):
                        return idx
                else:
                    return idx
        # Relaxed fallback
        for idx in range(start_idx, end_idx):
            if re.match(rf"^{q}\.?(?:\s|$)", recs[idx].text.strip()):
                return idx
        return None

    # --- Parse Part 5 answers (101..130) ---
    p5_pos: list[tuple[int, int]] = []
    cur = key_end_idx
    for q in range(101, 131):
        pos = find_ans_q(q, cur, p6_idx)
        if pos is None:
            raise RuntimeError(f"Test {test_no}: missing Part 5 answer block Q{q}")
        p5_pos.append((q, pos))
        cur = pos + 1

    for i, (q, s_idx) in enumerate(p5_pos):
        e_idx = p5_pos[i + 1][1] if i + 1 < len(p5_pos) else p6_idx
        lines = [r.text for r in recs[s_idx:e_idx]]
        # Split off ▼ Vocabulary Check if present
        vocab_lines: list[str] = []
        for k, ln in enumerate(lines):
            if "▼ Vocabulary Check" in ln or "Vocabulary Check" in ln:
                vocab_lines = lines[k + 1 :]
                lines = lines[:k]
                break
        block = "\n".join(lines)
        # Extract ▶ translation and ▶ 解析 explanation
        parts_tri = block.split("▶")
        if len(parts_tri) >= 3:
            trans = clean_zh_text(parts_tri[1])
            expl_raw = "▶".join(parts_tri[2:])
            expl_raw = re.sub(r"^\s*解析\s*", "", expl_raw)
            expl = clean_zh_text(expl_raw)
        elif len(parts_tri) == 2:
            trans = ""
            expl = clean_zh_text(re.sub(r"^\s*解析\s*", "", parts_tri[1]))
        else:
            trans = ""
            expl = clean_zh_text(block)
        questions[q].translation_zh = trans
        questions[q].explanation_md = expl
        if vocab_lines:
            questions[q].vocab = parse_vocab_block(vocab_lines)

    # --- Parse Part 6 & Part 7 answers (131..200) ---
    # Align with passage ranges from Question Booklet!
    # Find each passage header in answer booklet by matching `Questions {qf}-` or locating question qf
    passage_by_qf = {p.q_from: p for p in passages}
    # Scan all `Questions NNN-NNN` (or `~` / `–`) headers in answer booklet
    ans_p_headers: dict[int, int] = {}
    for idx in range(p6_idx, len(recs)):
        m = re.match(r"^Questions\s+(\d{3})\s*[-–—~]", recs[idx].text.strip())
        if m:
            qf = int(m.group(1))
            if qf in passage_by_qf and qf not in ans_p_headers:
                ans_p_headers[qf] = idx

    # Build ordered list of (passage, start_idx)
    ordered_p = sorted(passages, key=lambda p: p.q_from)
    p_starts: list[tuple[ParsedPassage, int]] = []
    search_cursor = p6_idx
    for p in ordered_p:
        if p.q_from in ans_p_headers and ans_p_headers[p.q_from] >= search_cursor:
            st = ans_p_headers[p.q_from]
        else:
            # Fallback: find the question number q_from directly
            q_found = find_ans_q(p.q_from, search_cursor, len(recs))
            st = q_found if q_found is not None else search_cursor
        p_starts.append((p, st))
        search_cursor = st + 1

    for idx_p, (p, st) in enumerate(p_starts):
        en = p_starts[idx_p + 1][1] if idx_p + 1 < len(p_starts) else len(recs)
        # Trim trailing "Test XX" footer at end of last passage
        if idx_p + 1 == len(p_starts):
            while en > st and re.fullmatch(r"Test\s+0?\d{1,2}|", recs[en - 1].text.strip()):
                en -= 1

        # Find each question q in p.q_from..p.q_to inside [st, en)
        q_pos: list[tuple[int, int]] = []
        q_cur = st
        for q in range(p.q_from, p.q_to + 1):
            pos = find_ans_q(q, q_cur, en)
            if pos is None:
                raise RuntimeError(f"Test {test_no}: missing answer block for P{p.part} Q{q}")
            q_pos.append((q, pos))
            q_cur = pos + 1

        # Passage Chinese translation = between header line(s) and first question
        first_q_pos = q_pos[0][1]
        trans_start = st
        if re.match(r"^Questions\s+\d+", recs[trans_start].text.strip()):
            trans_start += 1
            if trans_start < first_q_pos and recs[trans_start].text.strip().lower().startswith("refer to"):
                trans_start += 1
                if (
                    trans_start < first_q_pos
                    and not recs[trans_start - 1].text.strip().endswith(".")
                    and re.fullmatch(r"[A-Za-z0-9,\s\-]+?\.", recs[trans_start].text.strip())
                ):
                    trans_start += 1
        trans_lines = [r.text for r in recs[trans_start:first_q_pos]]
        for k, ln in enumerate(trans_lines):
            if "Vocabulary Check" in ln:
                p.vocab.extend(parse_vocab_block(trans_lines[k + 1 :]))
                trans_lines = trans_lines[:k]
                break
        p.translation_zh = clean_zh_text("\n".join(trans_lines))

        # Parse each question explanation + trailing Vocabulary Check on last question
        for idx_q, (q, qs) in enumerate(q_pos):
            qe = q_pos[idx_q + 1][1] if idx_q + 1 < len(q_pos) else en
            lines = [r.text for r in recs[qs:qe]]
            vocab_lines = []
            for k, ln in enumerate(lines):
                if "Vocabulary Check" in ln:
                    vocab_lines = lines[k + 1 :]
                    lines = lines[:k]
                    break
            if vocab_lines:
                p.vocab.extend(parse_vocab_block(vocab_lines))

            block = "\n".join(lines)
            # Extract explanation starting from '→' (or '▶')
            m_arrow = re.search(r"[→▶]\s*(.*)", block, flags=re.DOTALL)
            if m_arrow:
                expl = clean_zh_text(m_arrow.group(1))
                # Also extract Chinese translation of question & options for Part 7 (between (D)... and →)
                before_arrow = block[: m_arrow.start()]
                m_d = re.search(r"\(D\)[^\n]*\n(.*)", before_arrow, flags=re.DOTALL)
                q_trans = ""
                if m_d and re.search(r"[\u4e00-\u9fff]", m_d.group(1)):
                    q_trans = clean_zh_text(m_d.group(1))
                questions[q].translation_zh = q_trans
                questions[q].explanation_md = expl
            else:
                questions[q].explanation_md = clean_zh_text(block)


def rule_based_category(q: ParsedQuestion, passage: ParsedPassage | None) -> str:
    """Fast deterministic fallback classifier into our closed taxonomy."""
    expl = q.explanation_md
    stem = q.stem_md.lower()
    opts = list(q.options.values())

    if q.part in (5, 6):
        # Sentence insertion in Part 6 (long sentence options)
        if q.part == 6 and all(len(o.split()) >= 5 for o in opts if o):
            return "句子插入"
        if any(k in expl for k in ["从属连词", "并列连词", "连词", "定语从句", "名词性从句", "状语从句", "关系代词", "关系副词"]):
            return "连词与从句"
        if any(k in expl for k in ["介词", "介宾", "固定搭配", "短语"]):
            return "介词与固定搭配"
        if any(k in expl for k in ["人称代词", "物主代词", "反身代词", "指示代词", "不定代词", "代词", "限定词"]):
            return "代词与限定词"
        if any(k in expl for k in ["不定式", "动名词", "现在分词", "过去分词", "分词", "非谓语"]):
            return "非谓语动词"
        if any(k in expl for k in ["时态", "被动语态", "主动语态", "主谓一致", "虚拟语气", "情态动词", "谓语动词"]):
            return "动词时态与语态"
        if any(k in expl for k in ["比较级", "最高级"]):
            return "比较级与修饰"
        if any(k in expl for k in ["词性", "词形", "名词形式", "形容词形式", "副词修饰", "修饰动词", "修饰名词", "适当形态"]):
            return "词性辨析"
        if q.part == 6 and any(k in expl for k in ["上下文", "上句", "下句", "前后", "脉络"]):
            return "篇章句意衔接"
        return "词汇语义辨析"

    # Part 7
    if "[1]" in stem and "[2]" in stem:
        return "句子插入"
    if "closest in meaning" in stem or "mean when" in stem:
        return "同义替换词汇"
    if " not " in f" {stem} " or "true about" in stem or "except" in stem:
        return "排除题(NOT/TRUE)"
    if any(k in stem for k in ["purpose", "mainly about", "why is", "why did", "written", "main idea"]):
        return "主旨与目的"
    if any(k in stem for k in ["imply", "implied", "infer", "inferred", "most likely", "suggest", "probably"]):
        return "推理与暗示"
    if passage and passage.passage_type in ("double", "triple") and any(
        k in expl for k in ["第一篇", "第二篇", "第三篇", "两篇", "邮件中", "表格", "结合"]
    ):
        return "跨文档综合推理"
    return "细节定位"


def load_cached_categories() -> dict[str, str]:
    if not CACHE_CATEGORIES.exists():
        return {}
    try:
        data = json.loads(CACHE_CATEGORIES.read_text(encoding="utf-8"))
        return {k: v for k, v in data.items() if isinstance(v, str)}
    except Exception:
        return {}


def build_sqlite(
    passages: list[ParsedPassage],
    questions: list[ParsedQuestion],
    category_source: str,
) -> None:
    OUT_RES.mkdir(parents=True, exist_ok=True)
    tmp_db = OUT_RES / "bank.db.tmp"
    if tmp_db.exists():
        tmp_db.unlink()

    conn = sqlite3.connect(tmp_db)
    cur = conn.cursor()
    cur.executescript(
        """
        PRAGMA journal_mode=OFF;
        PRAGMA synchronous=OFF;

        CREATE TABLE meta (
            key TEXT PRIMARY KEY,
            value TEXT NOT NULL
        );

        CREATE TABLE passages (
            id TEXT PRIMARY KEY,
            test_no INTEGER NOT NULL,
            part INTEGER NOT NULL,
            passage_type TEXT NOT NULL,
            q_from INTEGER NOT NULL,
            q_to INTEGER NOT NULL,
            passage_md TEXT NOT NULL,
            translation_zh TEXT NOT NULL,
            vocab_json TEXT NOT NULL,
            source_pages_json TEXT NOT NULL
        );

        CREATE TABLE questions (
            id TEXT PRIMARY KEY,
            test_no INTEGER NOT NULL,
            part INTEGER NOT NULL,
            q_no INTEGER NOT NULL,
            passage_id TEXT,
            stem_md TEXT NOT NULL,
            options_json TEXT NOT NULL,
            answer TEXT NOT NULL,
            translation_zh TEXT NOT NULL,
            explanation_md TEXT NOT NULL,
            vocab_json TEXT NOT NULL,
            category TEXT NOT NULL,
            source_pages_json TEXT NOT NULL,
            audio_id TEXT,
            FOREIGN KEY (passage_id) REFERENCES passages(id)
        );

        CREATE TABLE audio_files (
            id TEXT PRIMARY KEY,
            test_no INTEGER NOT NULL,
            part INTEGER NOT NULL,
            file_path TEXT NOT NULL,
            start_ms INTEGER,
            end_ms INTEGER
        );

        CREATE INDEX idx_questions_test_part ON questions(test_no, part, q_no);
        CREATE INDEX idx_questions_part_cat ON questions(part, category);
        CREATE INDEX idx_questions_passage ON questions(passage_id);
        """
    )

    cur.executemany(
        """
        INSERT INTO passages (
            id, test_no, part, passage_type, q_from, q_to,
            passage_md, translation_zh, vocab_json, source_pages_json
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        """,
        [
            (
                p.id,
                p.test_no,
                p.part,
                p.passage_type,
                p.q_from,
                p.q_to,
                p.passage_md,
                p.translation_zh,
                json.dumps(p.vocab, ensure_ascii=False),
                json.dumps(p.source_pages),
            )
            for p in passages
        ],
    )

    cur.executemany(
        """
        INSERT INTO questions (
            id, test_no, part, q_no, passage_id, stem_md, options_json,
            answer, translation_zh, explanation_md, vocab_json,
            category, source_pages_json, audio_id
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)
        """,
        [
            (
                q.id,
                q.test_no,
                q.part,
                q.q_no,
                q.passage_id,
                q.stem_md,
                json.dumps(q.options, ensure_ascii=False),
                q.answer,
                q.translation_zh,
                q.explanation_md,
                json.dumps(q.vocab, ensure_ascii=False),
                q.category,
                json.dumps(q.source_pages),
            )
            for q in questions
        ],
    )

    meta_rows = [
        ("schema_version", "1.1"),
        ("source", "02_阅读1000题逐题解析索引.md"),
        ("built_at", datetime.now(timezone.utc).isoformat()),
        ("question_count", str(len(questions))),
        ("passage_count", str(len(passages))),
        ("category_source", category_source),
    ]
    cur.executemany("INSERT INTO meta(key, value) VALUES (?, ?)", meta_rows)
    conn.commit()
    try:
        from build_dict import ECDICT_CSV, populate_dict

        if ECDICT_CSV.exists():
            d_stats = populate_dict(conn, ECDICT_CSV)
            print("Populated dict_entries:", d_stats)
    except Exception as exc:
        print(f"Note: skipped ECDICT dict_entries auto-populate ({exc})")
    cur.execute("VACUUM")
    conn.close()

    if OUT_DB.exists():
        OUT_DB.unlink()
    tmp_db.replace(OUT_DB)


def copy_static_resources(required_pages: set[int]) -> dict[str, Any]:
    OUT_IMAGES.mkdir(parents=True, exist_ok=True)
    OUT_GUIDES.mkdir(parents=True, exist_ok=True)

    missing_images: list[str] = []
    copied_images = 0
    for p in sorted(required_pages):
        fname = f"read_page_{p}.png"
        src = SRC_IMAGES / fname
        dst = OUT_IMAGES / fname
        if not src.exists():
            missing_images.append(fname)
            continue
        if not dst.exists() or dst.stat().st_size != src.stat().st_size:
            shutil.copy2(src, dst)
        copied_images += 1

    guides_manifest: list[dict[str, str]] = []
    for fname, title in GUIDE_FILES:
        src = SRC_DIR / fname
        dst = OUT_GUIDES / fname
        if src.exists():
            shutil.copy2(src, dst)
            guides_manifest.append({"file": fname, "title": title})

    (OUT_GUIDES / "manifest.json").write_text(
        json.dumps(guides_manifest, ensure_ascii=False, indent=2),
        encoding="utf-8",
    )
    return {
        "required_images": len(required_pages),
        "available_images": copied_images,
        "missing_images": missing_images,
        "guides_copied": len(guides_manifest),
    }


def main() -> int:
    print(f"Reading {SRC_MD} ...")
    md_text = SRC_MD.read_text(encoding="utf-8")
    pages = extract_pages(md_text)
    ans_start = find_booklet_split(pages)
    print(f"Extracted {len(pages)} PDF pages; 答案册 starts at PDF page {ans_start}.")

    q_tests = split_question_booklet_tests(pages, ans_start)
    a_tests = split_answer_booklet_tests(pages, ans_start)
    print(f"Question booklet tests: {sorted(q_tests.keys())}")
    print(f"Answer booklet tests:   {sorted(a_tests.keys())}")

    all_passages: list[ParsedPassage] = []
    all_questions: list[ParsedQuestion] = []
    cached_cats = load_cached_categories()
    llm_hits = 0

    for tno in range(1, 11):
        passages, q_map = parse_question_booklet_test(tno, q_tests[tno])
        parse_answer_booklet_test(tno, a_tests[tno], passages, q_map)
        p_lookup = {p.id: p for p in passages}
        for q_no in range(101, 201):
            q = q_map[q_no]
            if q.id in cached_cats:
                q.category = cached_cats[q.id]
                llm_hits += 1
            else:
                q.category = rule_based_category(q, p_lookup.get(q.passage_id or ""))
            all_questions.append(q)
        all_passages.extend(passages)

    # Strict validation audit
    anomalies: list[dict[str, Any]] = []
    image_only_passages: list[str] = []
    required_pages: set[int] = set()
    for p in all_passages:
        required_pages.update(p.source_pages)
        if not p.passage_md:
            # Original PDF embedded this passage (email screenshot / chart) as an image;
            # UI will automatically display `read_page_*.png` for it!
            image_only_passages.append(p.id)
            p.passage_md = "[原书图片排版材料，请查看左侧原书页图]"
        if not p.translation_zh:
            p.translation_zh = "[原书答案册未含纯文本译文，请结合页图与逐题解析]"

    for q in all_questions:
        required_pages.update(q.source_pages)
        if q.answer not in ("A", "B", "C", "D"):
            anomalies.append({"type": "bad_answer", "id": q.id, "answer": q.answer})
        if set(q.options.keys()) != {"A", "B", "C", "D"} or any(not v for v in q.options.values()):
            anomalies.append({"type": "bad_options", "id": q.id, "options": q.options})
        if q.part in (5, 7) and not q.stem_md:
            anomalies.append({"type": "empty_stem", "id": q.id})
        if not q.explanation_md:
            anomalies.append({"type": "empty_explanation", "id": q.id})

    cat_counts: dict[str, int] = {}
    for q in all_questions:
        cat_counts[q.category] = cat_counts.get(q.category, 0) + 1

    cat_source = "llm_cache" if llm_hits == len(all_questions) else (
        f"hybrid(llm={llm_hits},rule={len(all_questions)-llm_hits})" if llm_hits else "rule_v1"
    )

    build_sqlite(all_passages, all_questions, cat_source)
    asset_stats = copy_static_resources(required_pages)

    report = {
        "total_questions": len(all_questions),
        "total_passages": len(all_passages),
        "by_part": {
            "part5": sum(1 for q in all_questions if q.part == 5),
            "part6": sum(1 for q in all_questions if q.part == 6),
            "part7": sum(1 for q in all_questions if q.part == 7),
        },
        "category_source": cat_source,
        "category_distribution": dict(sorted(cat_counts.items(), key=lambda kv: -kv[1])),
        "image_only_passages": image_only_passages,
        "assets": asset_stats,
        "anomaly_count": len(anomalies),
        "anomalies": anomalies[:50],
    }
    REPORT_PATH.write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8")
    print(json.dumps({k: v for k, v in report.items() if k != "anomalies"}, ensure_ascii=False, indent=2))
    if anomalies:
        print(f"WARNING: Found {len(anomalies)} anomalies (first 10 shown):")
        for a in anomalies[:10]:
            print(" ", a)
        return 1
    print(f"SUCCESS: Built {OUT_DB} ({OUT_DB.stat().st_size / 1024 / 1024:.2f} MB) with 0 anomalies!")
    return 0


if __name__ == "__main__":
    sys.exit(main())
