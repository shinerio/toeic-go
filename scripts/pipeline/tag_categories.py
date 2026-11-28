"""
Offline batch LLM category tagger for the 1,000 TOEIC Reading questions.
Writes results incrementally to `scripts/pipeline/cache/categories.json` so it can be
resumed safely and reused by `build_bank.py`.

Usage:
    $env:OPENAI_BASE_URL="https://api.openai.com/v1"
    $env:OPENAI_API_KEY="sk-..."
    $env:OPENAI_MODEL="gpt-4o-mini"
    uv --cache-dir .uv-cache run scripts/pipeline/tag_categories.py
    uv --cache-dir .uv-cache run scripts/pipeline/build_bank.py
"""

from __future__ import annotations

import json
import os
import sqlite3
import sys
import time
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
DB_PATH = ROOT / "resources" / "bank.db"
CACHE_PATH = ROOT / "scripts" / "pipeline" / "cache" / "categories.json"

PART56_TAXONOMY = [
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
]

PART7_TAXONOMY = [
    "主旨与目的",
    "细节定位",
    "排除题(NOT/TRUE)",
    "推理与暗示",
    "同义替换词汇",
    "句子插入",
    "跨文档综合推理",
]


def call_llm(base_url: str, api_key: str, model: str, part_group: str, batch: list[dict]) -> dict[str, str]:
    allowed = PART56_TAXONOMY if part_group == "56" else PART7_TAXONOMY
    sys_prompt = (
        "你是 TOEIC 阅读考点分类器。请根据题干、选项和中文解析，为每道题分配唯一一个最准确的考点标签。\n"
        f"必须严格从以下列表中选择，禁止自造标签：{json.dumps(allowed, ensure_ascii=False)}\n"
        '仅输出严格 JSON 对象，格式为 {"R01_Q101": "标签", ...}，不要输出任何额外文字或代码块。'
    )
    user_payload = [
        {
            "id": item["id"],
            "part": item["part"],
            "stem": item["stem_md"][:240],
            "options": item["options_json"][:200],
            "explanation": item["explanation_md"][:220],
        }
        for item in batch
    ]
    body = json.dumps(
        {
            "model": model,
            "temperature": 0,
            "response_format": {"type": "json_object"},
            "messages": [
                {"role": "system", "content": sys_prompt},
                {"role": "user", "content": json.dumps(user_payload, ensure_ascii=False)},
            ],
        }
    ).encode("utf-8")

    url = base_url.rstrip("/") + "/chat/completions"
    req = urllib.request.Request(
        url,
        data=body,
        headers={
            "Content-Type": "application/json",
            "Authorization": f"Bearer {api_key}",
        },
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=90) as resp:
        raw = json.loads(resp.read().decode("utf-8"))
    content = raw["choices"][0]["message"]["content"].strip()
    if content.startswith("```"):
        content = content.strip("`").removeprefix("json").strip()
    parsed = json.loads(content)
    valid_set = set(allowed)
    return {k: v for k, v in parsed.items() if isinstance(v, str) and v in valid_set}


def main() -> int:
    base_url = os.environ.get("OPENAI_BASE_URL", "").strip()
    api_key = os.environ.get("OPENAI_API_KEY", "").strip()
    model = os.environ.get("OPENAI_MODEL", "gpt-4o-mini").strip()
    if not base_url or not api_key:
        print("请先设置环境变量 OPENAI_BASE_URL 和 OPENAI_API_KEY（可选 OPENAI_MODEL）。")
        return 1
    if not DB_PATH.exists():
        print(f"未找到 {DB_PATH}，请先运行 build_bank.py")
        return 1

    CACHE_PATH.parent.mkdir(parents=True, exist_ok=True)
    cache: dict[str, str] = {}
    if CACHE_PATH.exists():
        cache = json.loads(CACHE_PATH.read_text(encoding="utf-8"))

    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    rows = [dict(r) for r in conn.execute("SELECT id, part, stem_md, options_json, explanation_md FROM questions ORDER BY id")]
    conn.close()

    todo_56 = [r for r in rows if r["part"] in (5, 6) and r["id"] not in cache]
    todo_7 = [r for r in rows if r["part"] == 7 and r["id"] not in cache]
    print(f"已缓存 {len(cache)} 题；待打标 Part5/6={len(todo_56)} 题，Part7={len(todo_7)} 题。")

    batch_size = 20
    for grp, todo in [("56", todo_56), ("7", todo_7)]:
        for i in range(0, len(todo), batch_size):
            batch = todo[i : i + batch_size]
            res = call_llm(base_url, api_key, model, grp, batch)
            cache.update(res)
            CACHE_PATH.write_text(json.dumps(cache, ensure_ascii=False, indent=2), encoding="utf-8")
            print(f"[Part {grp}] 已完成 {min(i + batch_size, len(todo))}/{len(todo)} (总缓存 {len(cache)}/1000)")
            time.sleep(0.3)

    print("全部打标完成！请重新运行 build_bank.py 将结果写入 resources/bank.db。")
    return 0


if __name__ == "__main__":
    sys.exit(main())
