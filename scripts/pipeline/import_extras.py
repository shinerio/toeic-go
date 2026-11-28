"""
Import all remaining high-value reading & study assets into `resources/`:
  1. `assets/toeic2/backend/data/question_bank/{part5,part6,part7}.json` -> `bank.db` (test_no = 0, extra drill pool)
  2. All 13 Markdown study guides (`assets/toeic3` + `assets/toeic1/notes`) -> `resources/guides/` + grouped `manifest.json`
  3. 6,200+ Core TOEIC Vocabulary (NGSL-GR + TSL + BSL + NAWL + local ECDICT phonetics/glosses) -> `bank.db` (`core_vocab`)

Usage:
    uv --cache-dir .uv-cache run scripts/pipeline/import_extras.py
"""

from __future__ import annotations

import csv
import json
import re
import shutil
import sqlite3
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
DB_PATH = ROOT / "resources" / "bank.db"
OUT_GUIDES = ROOT / "resources" / "guides"

TOEIC2_QB = ROOT / "assets" / "toeic2" / "backend" / "data" / "question_bank"
TOEIC2_GRAMMAR = ROOT / "assets" / "toeic2" / "web" / "data" / "grammar"
TOEIC3_DIR = ROOT / "assets" / "toeic3"
TOEIC3_PACK = TOEIC3_DIR / "TOEIC_精读解析包"
TOEIC1_NOTES = ROOT / "assets" / "toeic1" / "notes"

# Lightweight Traditional -> Simplified character map for the 12 grammar micro-lessons
T2S_MAP = str.maketrans(
    "動詞時態線索說點構過體連關係從屬語氣虛擬比較級進階複數單個這對為會與從現經審無關後該問選題項義補結總表實例張轉達預訂會議報告部門負責經理總監客戶產品質量開發設計銷售營銷財務預算報銷採購供應商運輸發貨訂單發票收據退款賠償優惠折扣免費會員註冊帳號密碼登錄系統軟體硬體網路伺服器檔案資料夾備份更新維護檢查修理更換設備儀器展覽場館賓館飯店機票航班延誤取消改簽護照簽證出差培訓講座研討會實習應徵履歷面試錄取晉升調職離職退休薪資獎金福利保險請假加班準時遲到缺席規章制度政策條款協議合約簽署違約法律責任風險評估分析趨勢預測增長減少擴大縮小節省成本利潤營收業績目標計劃安排日程時間期限截止儘快立刻馬上隨時頻繁偶爾總是經常通常幾乎完全絕對顯然實際事實確切具體詳細簡短清楚明白理解知道認識認為覺得相信懷疑擔心期待希望建議推薦鼓勵支持反對拒絕接受同意允許禁止限制要求規定必須應該需要能夠可以願意適合符合滿足達到實現完成進行繼續停止結束開始建立創辦成立關閉合併收購擴張轉移變化改變調整修改改善提升降低增加減少選擇決定判斷確認驗證查詢調查研究測試實驗證明顯示表明說明解釋描述討論交流溝通通知告知提醒警告感謝抱歉遺憾祝賀歡迎介紹邀請參加出席舉辦舉行參觀訪問聯繫撥打回覆轉接留言附件下載上傳列印複印掃描郵寄快遞送達簽收領取歸還遺失損壞修理安裝拆卸操作運行啟動關閉節電環保安全衛生健康醫療藥物處方診所醫院藥房交通道路橋樑隧道車站機場碼頭停車駕照罰單擁堵維修施工建築樓層電梯空調暖氣照明水電網路訊號噪音乾淨整潔寬敞明亮舒適方便便宜昂貴免費划算值得優質劣質新鮮過期季節氣候天氣預報溫度溼度風雨雪霧陽光陰天晴朗陰暗",
    "动词时态线索说点构过体连关系从属语气虚拟比较级进阶复数单个这对为会与从现经审无关后该问选题项义补结总表实例张转达预订会议报告部门负责经理总监客户产品质量开发设计销售营销财务预算报销采购供应商运输发货订单发票收据退款赔偿优惠折扣免费会员注册帐号密码登录系统软体硬体网路伺服器档案资料夹备份更新维护检查修理更换设备仪器展览场馆宾馆饭店机票航班延误取消改签护照签证出差培训讲座研讨会实习应征履历面试录取晋升调职离职退休薪资奖金福利保险请假加班准时迟到缺席规章制度政策条款协议合约签署违约法律责任风险评估分析趋势预测增长减少扩大缩小节省成本利润营收业绩目标计划安排日程时间期限截止尽快立刻马上随时频繁偶尔总是经常通常几乎完全绝对显然实际事实确切具体详细简短清楚明白理解知道认识认为觉得相信怀疑担心期待希望建议推荐鼓励支持反对拒绝接受同意允许禁止限制要求规定必须应该需要能够可以愿意适合符合满足达到实现完成进行继续停止结束开始建立创办成立关闭合并收购扩张转移变化改变调整修改改善提升降低增加减少选择决定判断确认验证查询调查研究测试实验证明显示表明说明解释描述讨论交流沟通通知告知提醒警告感谢抱歉遗憾祝贺欢迎介绍邀请参加出席举办举行参观访问联系拨打回复转接留言附件下载上传列印复印扫描邮寄快递送达签收领取归还遗失损坏修理安装拆卸操作运行启动关闭节电环保安全卫生健康医疗药物处方诊所医院药房交通道路桥梁隧道车站机场码头停车驾照罚单拥堵维修施工建筑楼层电梯空调暖气照明水电网路讯号噪音干净整洁宽敞明亮舒适方便便宜昂贵免费划算值得优质劣质新鲜过期季节气候天气预报温度湿度风雨雪雾阳光阴天晴朗阴暗",
)

def to_simplified(text: str) -> str:
    return text.translate(T2S_MAP)

WORDLIST_DIR = ROOT / "scripts" / "pipeline" / "cache" / "wordlists"
ECDICT_CSV = ROOT / "scripts" / "pipeline" / "cache" / "ecdict.csv"

WORD_LISTS = {
    "NGSL": ("NGSL-GR_rank.csv", 1, 0, None),
    "TSL": ("TSL_12_stats.csv", 0, 1, None),
    "BSL": ("BSL_120_stats.csv", 0, 1, 2),
    "NAWL": ("NAWL_12_stats.csv", 0, 1, 2),
}
BAND_BOUNDS = [400, 800, 1200, 1600, 2000, 2400, 2800, 3200, 3800, 4400, 5050]

ALL_GUIDES: list[tuple[Path, str, str, str]] = [
    # (source_path, dest_filename, title, group)
    (TOEIC3_PACK / "05_阅读真题场景与核心题型专题总结.md", "g02_阅读真题场景与核心题型总结.md", "阅读真题场景与核心题型总结", "真题专题总结"),
    (TOEIC3_PACK / "06_TOEIC难点词汇短语搭配语法总结.md", "g03_难点词汇短语搭配语法总结.md", "难点词汇、短语搭配与语法总结", "真题专题总结"),
    (TOEIC3_PACK / "07_TOEIC各部分易错点与阅读技巧总结.md", "g04_各部分易错点与阅读技巧总结.md", "各部分易错点与阅读技巧总结", "真题专题总结"),
    (TOEIC3_PACK / "04_听力会话场景与图表专题总结.md", "g05_听力会话场景与图表专题总结.md", "听力会话场景与图表专题总结", "真题专题总结"),
    (TOEIC3_DIR / "TOEIC真题总结-重写版.md", "g06_TOEIC真题总结.md", "TOEIC 真题核心规律总览", "真题专题总结"),
    (TOEIC1_NOTES / "04_语法点.md", "n01_核心语法考点.md", "核心语法考点精编", "核心知识笔记"),
    (TOEIC1_NOTES / "03_固定搭配.md", "n02_高频固定搭配.md", "高频固定搭配与介词", "核心知识笔记"),
    (TOEIC1_NOTES / "07_易混词辨析.md", "n03_易混词辨析.md", "形近/义近易混词辨析", "核心知识笔记"),
    (TOEIC1_NOTES / "02_高频词汇.md", "n04_高频词汇精编.md", "高频商务词汇精编", "核心知识笔记"),
    (TOEIC1_NOTES / "06_商务场景表达.md", "n05_商务场景表达.md", "商务邮件与会议场景表达", "核心知识笔记"),
    (TOEIC1_NOTES / "05_长难句.md", "n06_长难句拆解.md", "Part 7 长难句结构拆解", "核心知识笔记"),
    (TOEIC1_NOTES / "01_试题集.md", "n07_精编试题集.md", "精编真题与详解 (33 题)", "核心知识笔记"),
]


def map_grammar_category(raw_cat: str, part: int, stem: str = "", expl: str = "") -> str:
    low = (raw_cat or "").lower()
    if part in (5, 6):
        if "tense" in low or "passive" in low or "subject-verb" in low or "modal" in low or "subjunctive" in low or "conditional" in low:
            return "动词时态与语态"
        if "gerund" in low or "infinitive" in low or "participle" in low:
            return "非谓语动词"
        if "preposition" in low or "collocation" in low:
            return "介词与固定搭配"
        if "conjunction" in low or "clause" in low or "relative" in low:
            return "连词与从句"
        if "pronoun" in low or "determiner" in low or "article" in low:
            return "代词与限定词"
        if "compar" in low or "superlative" in low:
            return "比较级与修饰"
        if "word form" in low or "part of speech" in low or "adjective" in low or "adverb" in low or "noun" in low:
            return "词性辨析"
        # Heuristic fallback from explanation
        el = expl.lower()
        if any(k in el for k in ("passive", "past tense", "future", "present perfect", "singular verb", "plural verb")):
            return "动词时态与语态"
        if any(k in el for k in ("participle", "infinitive", "gerund")):
            return "非谓语动词"
        if "preposition" in el:
            return "介词与固定搭配"
        if any(k in el for k in ("adjective", "adverb", "noun", "word form")):
            return "词性辨析"
        if any(k in el for k in ("conjunction", "clause")):
            return "连词与从句"
        return "词汇语义辨析"

    sl = stem.lower()
    if " not " in f" {sl} " or "true about" in sl or "except" in sl:
        return "排除题(NOT/TRUE)"
    if any(k in sl for k in ("purpose", "why did", "why is", "mainly about")):
        return "主旨与目的"
    if any(k in sl for k in ("imply", "implied", "infer", "most likely", "suggest", "indicated")):
        return "推理与暗示"
    if "closest in meaning" in sl:
        return "同义替换词汇"
    return "细节定位"


def resolve_answer_letter(options: list[str], answer_val) -> str:
    letters = ["A", "B", "C", "D"]
    if isinstance(answer_val, int):
        # toeic2 Part 7 uses 1-based index (1..4)
        idx = answer_val - 1 if 1 <= answer_val <= 4 else answer_val
        return letters[idx] if 0 <= idx < 4 else "A"
    s = str(answer_val).strip()
    if s.upper() in letters:
        return s.upper()
    for i, opt in enumerate(options[:4]):
        if opt.strip().lower() == s.lower():
            return letters[i]
    return "A"


def import_toeic2_questions(conn: sqlite3.Connection) -> dict[str, int]:
    cur = conn.cursor()
    # Clean previous test_no=0 imports so script is 100% idempotent
    cur.execute("DELETE FROM questions WHERE test_no = 0")
    cur.execute("DELETE FROM passages WHERE test_no = 0")

    counts = {"part5": 0, "part6": 0, "part7": 0, "passages": 0}
    q_seq = 1

    # Part 5
    p5_path = TOEIC2_QB / "part5.json"
    if p5_path.exists():
        data = json.loads(p5_path.read_text(encoding="utf-8"))
        for idx, item in enumerate(data, start=1):
            opts_list = item.get("options") or []
            if len(opts_list) != 4:
                continue
            opts = {k: opts_list[i] for i, k in enumerate(["A", "B", "C", "D"])}
            ans = resolve_answer_letter(opts_list, item.get("answer"))
            cat = map_grammar_category(
                item.get("grammar_category", ""),
                5,
                item.get("sentence", ""),
                item.get("explanation", ""),
            )
            qid = f"T2_P5_{idx:03d}"
            cur.execute(
                """
                INSERT OR REPLACE INTO questions (
                    id, test_no, part, q_no, passage_id, stem_md, options_json,
                    answer, translation_zh, explanation_md, vocab_json,
                    category, source_pages_json, audio_id
                ) VALUES (?, 0, 5, ?, NULL, ?, ?, ?, '', ?, '[]', ?, '[]', NULL)
                """,
                (
                    qid,
                    q_seq,
                    item.get("sentence", "").strip(),
                    json.dumps(opts, ensure_ascii=False),
                    ans,
                    item.get("explanation", "").strip(),
                    cat,
                ),
            )
            counts["part5"] += 1
            q_seq += 1

    # Part 6
    p6_path = TOEIC2_QB / "part6.json"
    if p6_path.exists():
        data = json.loads(p6_path.read_text(encoding="utf-8"))
        for idx, p in enumerate(data, start=1):
            qs = p.get("questions") or []
            if not qs:
                continue
            pid = f"T2_P6_{idx:03d}"
            q_from = q_seq
            q_to = q_seq + len(qs) - 1
            cur.execute(
                """
                INSERT OR REPLACE INTO passages (
                    id, test_no, part, passage_type, q_from, q_to,
                    passage_md, translation_zh, vocab_json, source_pages_json
                ) VALUES (?, 0, 6, ?, ?, ?, ?, '', '[]', '[]')
                """,
                (
                    pid,
                    p.get("passage_type", "passage"),
                    q_from,
                    q_to,
                    p.get("passage", "").strip(),
                ),
            )
            counts["passages"] += 1
            for q in qs:
                opts_list = q.get("options") or []
                if len(opts_list) != 4:
                    continue
                opts = {k: opts_list[i] for i, k in enumerate(["A", "B", "C", "D"])}
                ans = resolve_answer_letter(opts_list, q.get("answer"))
                bnum = q.get("blank_number", 1)
                cat = map_grammar_category("", 6, "", q.get("explanation", ""))
                qid = f"{pid}_B{bnum}"
                cur.execute(
                    """
                    INSERT OR REPLACE INTO questions (
                        id, test_no, part, q_no, passage_id, stem_md, options_json,
                        answer, translation_zh, explanation_md, vocab_json,
                        category, source_pages_json, audio_id
                    ) VALUES (?, 0, 6, ?, ?, ?, ?, ?, '', ?, '[]', ?, '[]', NULL)
                    """,
                    (
                        qid,
                        q_seq,
                        pid,
                        f"请选择文章第 ({bnum}) 处空缺的最佳选项：",
                        json.dumps(opts, ensure_ascii=False),
                        ans,
                        q.get("explanation", "").strip(),
                        cat,
                    ),
                )
                counts["part6"] += 1
                q_seq += 1

    # Part 7
    p7_path = TOEIC2_QB / "part7.json"
    if p7_path.exists():
        data = json.loads(p7_path.read_text(encoding="utf-8"))
        for idx, p in enumerate(data, start=1):
            qs = p.get("questions") or []
            if not qs:
                continue
            pid = f"T2_P7_{idx:03d}"
            q_from = q_seq
            q_to = q_seq + len(qs) - 1
            cur.execute(
                """
                INSERT OR REPLACE INTO passages (
                    id, test_no, part, passage_type, q_from, q_to,
                    passage_md, translation_zh, vocab_json, source_pages_json
                ) VALUES (?, 0, 7, ?, ?, ?, ?, '', '[]', '[]')
                """,
                (
                    pid,
                    p.get("passage_type", "passage"),
                    q_from,
                    q_to,
                    p.get("passage", "").strip(),
                ),
            )
            counts["passages"] += 1
            for q_i, q in enumerate(qs, start=1):
                opts_list = q.get("options") or []
                if len(opts_list) != 4:
                    continue
                opts = {k: opts_list[i] for i, k in enumerate(["A", "B", "C", "D"])}
                ans = resolve_answer_letter(opts_list, q.get("answer"))
                stem = q.get("question", "").strip()
                cat = map_grammar_category("", 7, stem, q.get("explanation", ""))
                qid = f"{pid}_Q{q_i}"
                cur.execute(
                    """
                    INSERT OR REPLACE INTO questions (
                        id, test_no, part, q_no, passage_id, stem_md, options_json,
                        answer, translation_zh, explanation_md, vocab_json,
                        category, source_pages_json, audio_id
                    ) VALUES (?, 0, 7, ?, ?, ?, ?, ?, '', ?, '[]', ?, '[]', NULL)
                    """,
                    (
                        qid,
                        q_seq,
                        pid,
                        stem,
                        json.dumps(opts, ensure_ascii=False),
                        ans,
                        q.get("explanation", "").strip(),
                        cat,
                    ),
                )
                counts["part7"] += 1
                q_seq += 1

    conn.commit()
    return counts


def import_toeic1_curated_questions(conn: sqlite3.Connection) -> int:
    """Parse curated reading questions from `assets/toeic1/notes/01_试题集.md` into bank.db."""
    src = TOEIC1_NOTES / "01_试题集.md"
    if not src.exists():
        return 0
    raw = src.read_text(encoding="utf-8")
    # Strip HTML comment template
    raw = re.sub(r"<!--.*?-->", "", raw, flags=re.DOTALL)

    sections = re.split(r"(?m)^##\s+#(\d+)\s*·\s*Part\s*(\d)\s*·\s*(.+?)\s*$", raw)
    cur = conn.cursor()
    cur.execute("DELETE FROM questions WHERE id LIKE 'T1_Q%'")

    added = 0
    for i in range(1, len(sections), 4):
        num = int(sections[i])
        part = int(sections[i + 1])
        topic = sections[i + 2].strip()
        body = sections[i + 3]
        if part not in (5, 6, 7):
            continue

        # Extract blockquote stem + options
        quote_lines = [
            ln.lstrip(">").strip()
            for ln in body.splitlines()
            if ln.strip().startswith(">")
        ]
        quote_text = "\n".join(quote_lines)
        m_opts = re.search(
            r"\(A\)\s*(.*?)\s*\(B\)\s*(.*?)\s*\(C\)\s*(.*?)\s*\(D\)\s*(.*)",
            quote_text,
            flags=re.DOTALL,
        )
        if not m_opts:
            continue
        stem = quote_text[: m_opts.start()].strip()
        opts = {
            "A": m_opts.group(1).strip(),
            "B": m_opts.group(2).strip(),
            "C": m_opts.group(3).strip(),
            "D": m_opts.group(4).strip(),
        }
        m_ans = re.search(r"\*\*答案\*\*[：:]\s*([A-D])", body)
        if not m_ans:
            continue
        answer = m_ans.group(1)

        m_trans = re.search(r"\*\*译文\*\*[：:]\s*(.+)", body)
        trans_zh = m_trans.group(1).strip() if m_trans else ""

        m_expl = re.search(r"\*\*解析\*\*\s*\r?\n(.*)", body, flags=re.DOTALL)
        expl_md = m_expl.group(1).strip() if m_expl else ""

        # Classify category using topic + explanation
        cat = map_grammar_category(topic, part, stem, topic + " " + expl_md)
        if part in (5, 6):
            combo = topic + " " + expl_md[:250]
            if any(k in combo for k in ("介词", "搭配", "prior to", "in ", "at ", "on ")):
                cat = "介词与固定搭配"
            elif any(k in combo for k in ("代词", "主格", "宾格", "反身", "所有格")):
                cat = "代词与限定词"
            elif any(k in combo for k in ("最高级", "比较级")):
                cat = "比较级与修饰"
            elif any(k in combo for k in ("连词", "从句")):
                cat = "连词与从句"
            elif any(k in combo for k in ("非谓语", "分词", "动名词", "不定式")):
                cat = "非谓语动词"
            elif any(k in combo for k in ("时态", "语态", "谓语", "主谓一致", "过去式")):
                cat = "动词时态与语态"
            elif any(k in combo for k in ("词性", "名词", "形容词", "副词")):
                cat = "词性辨析"

        qid = f"T1_Q{num:03d}"
        cur.execute(
            """
            INSERT OR REPLACE INTO questions (
                id, test_no, part, q_no, passage_id, stem_md, options_json,
                answer, translation_zh, explanation_md, vocab_json,
                category, source_pages_json, audio_id
            ) VALUES (?, 0, ?, ?, NULL, ?, ?, ?, ?, ?, '[]', ?, '[]', NULL)
            """,
            (
                qid,
                part,
                500 + num,
                stem,
                json.dumps(opts, ensure_ascii=False),
                answer,
                trans_zh,
                expl_md,
                cat,
            ),
        )
        added += 1

    conn.commit()
    return added


def sync_all_guides() -> int:
    OUT_GUIDES.mkdir(parents=True, exist_ok=True)
    # Remove old guide files before rebuilding manifest cleanly
    for old in OUT_GUIDES.glob("*.md"):
        old.unlink()

    manifest = []
    out_images = ROOT / "resources" / "images"
    out_images.mkdir(parents=True, exist_ok=True)
    src_images = TOEIC3_PACK / "images"
    copied_guide_imgs = 0

    for src, dst_name, title, group in ALL_GUIDES:
        if not src.exists():
            continue
        md_body = src.read_text(encoding="utf-8")
        # Copy any referenced local images (e.g., images/test1_q150_letter.png) into resources/images/
        for img_name in re.findall(r"!\[[^\]]*\]\((?:[^)]*/)?images/([^)/\\]+\.(?:png|jpg|jpeg|webp))\)", md_body, flags=re.IGNORECASE):
            src_img = src_images / img_name
            dst_img = out_images / img_name
            if src_img.exists() and (not dst_img.exists() or dst_img.stat().st_size != src_img.stat().st_size):
                shutil.copy2(src_img, dst_img)
                copied_guide_imgs += 1
        shutil.copy2(src, OUT_GUIDES / dst_name)
        manifest.append({"file": dst_name, "title": title, "group": group})
    if copied_guide_imgs:
        print(f"Copied {copied_guide_imgs} guide-referenced images to {out_images}")

    # Convert the 12 structured grammar micro-lessons from toeic2 into clean Markdown guides
    if TOEIC2_GRAMMAR.exists():
        role_map = {"S": "主语", "V": "谓语", "O": "宾语", "M": "修饰/状语", "C": "补语"}
        for idx, gf in enumerate(sorted(TOEIC2_GRAMMAR.glob("*.json")), start=1):
            data = json.loads(gf.read_text(encoding="utf-8"))
            title = to_simplified(data.get("title") or gf.stem)
            point = to_simplified(data.get("point") or "")
            formula = to_simplified(data.get("formula") or "")

            md_lines = [
                f"# {title}（{data.get('category', '')}）",
                "",
                f"> **核心口诀**：{point}",
                "",
            ]
            if formula:
                md_lines += [f"**经典公式**：`{formula}`", ""]

            parts = (data.get("breakdown") or {}).get("parts") or []
            if parts:
                md_lines += ["## 句子结构拆解", ""]
                md_lines += ["| 成分 | 句段 |", "| --- | --- |"]
                for pt in parts:
                    role_lbl = role_map.get(pt.get("role", ""), pt.get("role", ""))
                    md_lines.append(f"| **{role_lbl}** | `{pt.get('text', '')}` |")
                md_lines.append("")

            table = data.get("table") or []
            if table:
                md_lines += ["## 高频规则速查表", "", "| 英文信号 / 示例 | 中文含义 | 解题规则 |", "| --- | --- | --- |"]
                for row in table:
                    en = str(row.get("en", "")).replace("|", "\\|")
                    zh = to_simplified(str(row.get("zh", ""))).replace("|", "\\|")
                    rule = to_simplified(str(row.get("rule", ""))).replace("|", "\\|")
                    md_lines.append(f"| `{en}` | {zh} | {rule} |")
                md_lines.append("")

            examples = data.get("examples") or []
            if examples:
                md_lines += ["## 商务真题例句", ""]
                for ex in examples:
                    md_lines.append(f"- {ex}")
                md_lines.append("")

            story = data.get("story") or []
            if story:
                md_lines += ["## 语境微故事", ""]
                for st in story:
                    md_lines.append(f"> {st}")
                md_lines.append("")

            drills = data.get("drills") or []
            if drills:
                md_lines += ["## 即学即练（自测）", ""]
                for di, d in enumerate(drills, start=1):
                    choices = " / ".join(f"`{c}`" for c in (d.get("choices") or []))
                    ans = d.get("answer", "")
                    fix = to_simplified(d.get("fix", ""))
                    md_lines.append(f"{di}. **{d.get('prompt', '')}**")
                    md_lines.append(f"   - 选项：{choices}")
                    md_lines.append(f"   - 答案：**`{ans}`** — {fix}")
                md_lines.append("")

            dst_name = f"m{idx:02d}_{gf.stem}.md"
            (OUT_GUIDES / dst_name).write_text("\n".join(md_lines), encoding="utf-8")
            manifest.append({"file": dst_name, "title": title, "group": "12 大语法精讲"})

    (OUT_GUIDES / "manifest.json").write_text(
        json.dumps(manifest, ensure_ascii=False, indent=2),
        encoding="utf-8",
    )
    return len(manifest)


def read_csv_rows(path: Path) -> list[list[str]]:
    raw = path.read_bytes()
    try:
        text = raw.decode("utf-8-sig")
    except UnicodeDecodeError:
        text = raw.decode("cp1252", errors="replace")
    return [row for row in csv.reader(text.splitlines()) if row]


def band_of(rank: int) -> int:
    for idx, bound in enumerate(BAND_BOUNDS, start=1):
        if rank <= bound:
            return idx
    return 11


def build_core_vocab(conn: sqlite3.Connection) -> dict[str, int]:
    cur = conn.cursor()
    cur.executescript(
        """
        DROP TABLE IF EXISTS core_vocab;
        CREATE TABLE core_vocab (
            word_lower TEXT PRIMARY KEY,
            word TEXT NOT NULL,
            phonetic TEXT NOT NULL DEFAULT '',
            meaning TEXT NOT NULL DEFAULT '',
            definition_en TEXT NOT NULL DEFAULT '',
            lists TEXT NOT NULL,
            band INTEGER NOT NULL DEFAULT 12,
            rank_order INTEGER NOT NULL DEFAULT 99999
        );
        CREATE INDEX idx_core_vocab_band ON core_vocab(band, rank_order);
        """
    )

    words: dict[str, dict] = {}
    per_list_counts: dict[str, int] = {}
    for list_name, (fname, w_col, r_col, _b_col) in WORD_LISTS.items():
        p = WORDLIST_DIR / fname
        if not p.exists():
            continue
        rows = read_csv_rows(p)[1:]
        cnt = 0
        for row in rows:
            if len(row) <= max(w_col, r_col):
                continue
            w = row[w_col].strip().lower()
            if not w or not re.fullmatch(r"[a-z][a-z'\-\s]{0,40}", w):
                continue
            rk = int(row[r_col].strip()) if row[r_col].strip().isdigit() else 99999
            entry = words.setdefault(w, {"word": w, "lists": [], "ngsl_rank": None, "min_rank": 99999})
            if list_name not in entry["lists"]:
                entry["lists"].append(list_name)
            if list_name == "NGSL":
                entry["ngsl_rank"] = rk
            entry["min_rank"] = min(entry["min_rank"], rk)
            cnt += 1
        per_list_counts[list_name] = cnt

    if not words:
        return {"total_core_vocab": 0}

    # Enrich phonetics, Chinese gloss, and English definition from cached ECDICT CSV (plus existing dict_entries)
    ecdict_meta: dict[str, tuple[str, str, str]] = {}
    if ECDICT_CSV.exists():
        with ECDICT_CSV.open("r", encoding="utf-8", errors="replace", newline="") as f:
            reader = csv.DictReader(f)
            for row in reader:
                w = (row.get("word") or "").strip().lower()
                if w not in words:
                    continue
                ph = (row.get("phonetic") or "").strip()
                tr_lines = [
                    ln.strip()
                    for ln in (row.get("translation") or "").replace("\\n", "\n").splitlines()
                    if ln.strip() and not ln.strip().startswith("[")
                ]
                tr = "；".join(tr_lines[:3])
                df_lines = [
                    ln.strip()
                    for ln in (row.get("definition") or "").replace("\\n", "\n").splitlines()
                    if ln.strip()
                ]
                df = "; ".join(df_lines[:2])
                if w not in ecdict_meta:
                    ecdict_meta[w] = (ph, tr, df)

    insert_rows = []
    for w, meta in words.items():
        ph, tr, df = ecdict_meta.get(w, ("", "", ""))
        if not tr:
            # Fallback to bank.dict_entries if available
            row = cur.execute(
                "SELECT phonetic, translation FROM dict_entries WHERE word_lower = ?1", (w,)
            ).fetchone()
            if row:
                ph = ph or row[0]
                tr = row[1]
        band = band_of(meta["ngsl_rank"]) if meta["ngsl_rank"] is not None else 12
        # Store comma-wrapped tags like ",TSL,BSL," so LIKE '%,TSL,%' is exact & fast
        lists_str = "," + ",".join(meta["lists"]) + ","
        insert_rows.append((w, meta["word"], ph, tr, df, lists_str, band, meta["min_rank"]))

    cur.executemany(
        """
        INSERT OR REPLACE INTO core_vocab (
            word_lower, word, phonetic, meaning, definition_en, lists, band, rank_order
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        """,
        insert_rows,
    )
    cur.execute(
        "INSERT OR REPLACE INTO meta(key, value) VALUES ('core_vocab_count', ?)",
        (str(len(insert_rows)),),
    )
    total_q = cur.execute("SELECT COUNT(*) FROM questions").fetchone()[0]
    cur.execute(
        "INSERT OR REPLACE INTO meta(key, value) VALUES ('question_count', ?)",
        (str(total_q),),
    )
    conn.commit()
    cur.execute("VACUUM")
    return {**per_list_counts, "total_core_vocab": len(insert_rows)}


def main() -> int:
    if not DB_PATH.exists():
        print("Missing bank.db, run build_bank.py first.")
        return 1
    conn = sqlite3.connect(DB_PATH)
    q_stats = import_toeic2_questions(conn)
    t1_added = import_toeic1_curated_questions(conn)
    g_count = sync_all_guides()
    v_stats = build_core_vocab(conn)
    total_q = conn.execute("SELECT COUNT(*) FROM questions").fetchone()[0]
    conn.close()

    size_mb = round(DB_PATH.stat().st_size / 1024 / 1024, 2)
    print(
        json.dumps(
            {
                "toeic2_imported": q_stats,
                "toeic1_curated_imported": t1_added,
                "total_questions_in_bank": total_q,
                "guides_total": g_count,
                "core_vocab": v_stats,
                "bank_db_mb": size_mb,
            },
            ensure_ascii=False,
            indent=2,
        )
    )
    return 0


if __name__ == "__main__":
    sys.exit(main())
