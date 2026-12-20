use chrono::Local;
use futures_util::StreamExt;
use rusqlite::{params, OptionalExtension};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::time::Duration;
use tauri::{AppHandle, Emitter, State};

use crate::db::DbState;
use crate::proxy::{build_client_for_feature, ProxyFeature};

fn now_iso() -> String {
    Local::now().format("%Y-%m-%dT%H:%M:%S").to_string()
}

#[derive(Serialize, Clone)]
pub struct AiNoteDto {
    pub id: i64,
    pub question_id: String,
    pub role: String,
    pub content: String,
    pub model: String,
    pub created_at: String,
}

#[derive(Serialize, Clone)]
struct AiStreamChunk {
    question_id: String,
    request_id: String,
    delta: String,
}

#[derive(Serialize, Clone)]
struct AiStreamDone {
    question_id: String,
    request_id: String,
    full_content: String,
    model: String,
}

#[derive(Serialize, Clone)]
struct AiStreamError {
    question_id: String,
    request_id: String,
    error: String,
}

struct AiConfig {
    base_url: String,
    api_key: String,
    model: String,
}

fn load_ai_config(db: &DbState) -> Result<AiConfig, String> {
    let conn = db.conn.lock().map_err(|e| e.to_string())?;
    let get = |k: &str| -> String {
        conn.query_row("SELECT value FROM settings WHERE key = ?1", [k], |r| r.get(0))
            .unwrap_or_default()
    };
    let base_url = get("ai_base_url").trim().trim_end_matches('/').to_string();
    let api_key = get("ai_api_key").trim().to_string();
    let model = get("ai_model").trim().to_string();
    if base_url.is_empty() || api_key.is_empty() || model.is_empty() {
        return Err("请先在「设置 → AI 讲解配置」中填写 API 地址、Key 和模型名称".to_string());
    }
    Ok(AiConfig {
        base_url,
        api_key,
        model,
    })
}

#[tauri::command]
pub fn list_ai_notes(db: State<'_, DbState>, question_id: String) -> Result<Vec<AiNoteDto>, String> {
    let conn = db.conn.lock().map_err(|e| e.to_string())?;
    let mut stmt = conn
        .prepare(
            "SELECT id, question_id, role, content, model, created_at FROM ai_notes WHERE question_id = ?1 ORDER BY id ASC",
        )
        .map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map([&question_id], |r| {
            Ok(AiNoteDto {
                id: r.get(0)?,
                question_id: r.get(1)?,
                role: r.get(2)?,
                content: r.get(3)?,
                model: r.get(4)?,
                created_at: r.get(5)?,
            })
        })
        .map_err(|e| e.to_string())?;
    let mut out = Vec::new();
    for item in rows {
        out.push(item.map_err(|e| e.to_string())?);
    }
    Ok(out)
}

#[tauri::command]
pub fn clear_ai_notes(db: State<'_, DbState>, question_id: String) -> Result<(), String> {
    let conn = db.conn.lock().map_err(|e| e.to_string())?;
    conn.execute("DELETE FROM ai_notes WHERE question_id = ?1", [&question_id])
        .map_err(|e| e.to_string())?;
    Ok(())
}

#[tauri::command]
pub async fn test_ai_connection(db: State<'_, DbState>) -> Result<String, String> {
    let cfg = load_ai_config(&db)?;
    let client = build_client_for_feature(&db, ProxyFeature::Ai, |b| {
        b.timeout(Duration::from_secs(20))
    })?;

    let url = format!("{}/chat/completions", cfg.base_url);
    let payload = serde_json::json!({
        "model": cfg.model,
        "max_tokens": 16,
        "messages": [
            { "role": "user", "content": "Reply OK" }
        ]
    });

    let resp = client
        .post(&url)
        .bearer_auth(&cfg.api_key)
        .json(&payload)
        .send()
        .await
        .map_err(|e| format!("连接失败: {}", e))?;

    let status = resp.status();
    if !status.is_success() {
        let body = resp.text().await.unwrap_or_default();
        return Err(format!("接口返回 HTTP {}: {}", status.as_u16(), body.chars().take(200).collect::<String>()));
    }
    Ok(format!("连接成功（模型：{}）", cfg.model))
}

#[tauri::command]
pub async fn ai_explain_stream(
    app: AppHandle,
    db: State<'_, DbState>,
    question_id: String,
    user_chosen: Option<String>,
    user_message: Option<String>,
    request_id: String,
) -> Result<(), String> {
    let cfg = load_ai_config(&db)?;

    // Build focused question context + prior multi-turn history from SQLite
    let (system_prompt, history_msgs, user_turn_text) = {
        let conn = db.conn.lock().map_err(|e| e.to_string())?;
        let (part, stem, opts_json, answer, expl, cat, passage_id): (
            i64,
            String,
            String,
            String,
            String,
            String,
            Option<String>,
        ) = conn
            .query_row(
                "SELECT part, stem_md, options_json, answer, explanation_md, category, passage_id FROM bank.questions WHERE id = ?1",
                [&question_id],
                |r| {
                    Ok((
                        r.get(0)?,
                        r.get(1)?,
                        r.get(2)?,
                        r.get(3)?,
                        r.get(4)?,
                        r.get(5)?,
                        r.get(6)?,
                    ))
                },
            )
            .map_err(|e| format!("读取题目上下文失败: {}", e))?;

        let passage_text: String = if let Some(ref pid) = passage_id {
            conn.query_row(
                "SELECT passage_md FROM bank.passages WHERE id = ?1",
                [pid],
                |r| r.get(0),
            )
            .unwrap_or_default()
        } else {
            String::new()
        };

        let wrong_count: i64 = conn
            .query_row(
                "SELECT wrong_count FROM wrong_book WHERE question_id = ?1",
                [&question_id],
                |r| r.get(0),
            )
            .optional()
            .unwrap_or(None)
            .unwrap_or(0);

        let opts: HashMap<String, String> = serde_json::from_str(&opts_json).unwrap_or_default();
        let opt_keys: &[&str] = if part == 2 {
            &["A", "B", "C"]
        } else {
            &["A", "B", "C", "D"]
        };
        let opts_formatted = opt_keys
            .iter()
            .map(|k| format!("({}) {}", k, opts.get(*k).cloned().unwrap_or_default()))
            .collect::<Vec<_>>()
            .join("\n");

        let chosen_desc = user_chosen
            .as_deref()
            .filter(|s| !s.is_empty())
            .unwrap_or("未作答");

        let is_listening = (1..=4).contains(&part);
        let passage_snippet: String = if passage_text.is_empty() {
            String::new()
        } else {
            let hdr = if is_listening {
                "【听力对话/独白原文】"
            } else {
                "【所属文章节选】"
            };
            format!(
                "\n{}\n{}\n",
                hdr,
                passage_text.chars().take(1800).collect::<String>()
            )
        };

        let sys = if is_listening {
            format!(
                "你是精准高效的 TOEIC 听力私教。请不要机械重复整篇中文翻译。\n\
                用简洁中文输出，重点包含：\n\
                1. **听音定位线索**：指出音频原文中决定答案的关键词、同义替换或语气转折；\n\
                2. **干扰项排雷**：拆解学生错选项为何是陷阱（如原词重现/近音混淆/答非所问/时态错位），并简析其余干扰项；\n\
                3. **1 条可迁移听音规律**：提炼 1 条实战听题抓手。\n\n\
                【题目信息】Part {} (听力) | 考点：{} | 历史错次：{}\n\
                {}\
                【题干/问句原文】{}\n\
                【选项原文】\n{}\n\
                【正确答案】{}\n\
                【学生作答】{}\n\
                【原书补充】{}",
                part,
                cat,
                wrong_count,
                passage_snippet,
                if stem.is_empty() { "(Part 1 照片描述)" } else { &stem },
                opts_formatted,
                answer,
                chosen_desc,
                expl.chars().take(600).collect::<String>()
            )
        } else {
            format!(
                "你是精准高效的 TOEIC 阅读私教。原书已提供全文中文翻译，请**不要重复整段翻译原文**。\n\
                用简洁中文输出，重点包含：\n\
                1. **秒杀线索**：指出定位正确答案的最快语法/语境抓手；\n\
                2. **错项排雷**：如果学生选错，直接拆解他所选干扰项的陷阱，并简析其余干扰项；\n\
                3. **1 条可迁移规律**：提炼 1 条下次遇到同类题直接能用的短规则。\n\n\
                【题目信息】Part {} | 考点：{} | 历史错次：{}\n\
                {}\
                【题干】{}\n\
                【选项】\n{}\n\
                【正确答案】{}\n\
                【学生作答】{}\n\
                【原书解析】{}",
                part,
                cat,
                wrong_count,
                passage_snippet,
                if stem.is_empty() { "(Part 6 篇章填空)" } else { &stem },
                opts_formatted,
                answer,
                chosen_desc,
                expl.chars().take(600).collect::<String>()
            )
        };

        let mut stmt = conn
            .prepare("SELECT role, content FROM ai_notes WHERE question_id = ?1 ORDER BY id ASC LIMIT 12")
            .map_err(|e| e.to_string())?;
        let history: Vec<(String, String)> = stmt
            .query_map([&question_id], |r| Ok((r.get(0)?, r.get(1)?)))
            .map_err(|e| e.to_string())?
            .filter_map(|r| r.ok())
            .collect();

        let prompt_text = user_message
            .as_deref()
            .map(|s| s.trim())
            .filter(|s| !s.is_empty())
            .unwrap_or("请帮我讲解这道题的核心考点和选项排除思路。")
            .to_string();

        // Persist user prompt immediately
        conn.execute(
            "INSERT INTO ai_notes (question_id, role, content, model, created_at) VALUES (?1, 'user', ?2, ?3, ?4)",
            params![&question_id, &prompt_text, &cfg.model, now_iso()],
        )
        .map_err(|e| e.to_string())?;

        (sys, history, prompt_text)
    };

    let mut messages = vec![serde_json::json!({ "role": "system", "content": system_prompt })];
    for (role, content) in history_msgs {
        messages.push(serde_json::json!({ "role": role, "content": content }));
    }
    messages.push(serde_json::json!({ "role": "user", "content": user_turn_text }));

    let client = match build_client_for_feature(&db, ProxyFeature::Ai, |b| {
        b.connect_timeout(Duration::from_secs(15))
    }) {
        Ok(c) => c,
        Err(err_msg) => {
            let _ = app.emit(
                "ai:error",
                AiStreamError {
                    question_id,
                    request_id,
                    error: err_msg.clone(),
                },
            );
            return Err(err_msg);
        }
    };

    let url = format!("{}/chat/completions", cfg.base_url);
    let body = serde_json::json!({
        "model": cfg.model,
        "stream": true,
        "temperature": 0.3,
        "messages": messages
    });

    let resp = match client
        .post(&url)
        .bearer_auth(&cfg.api_key)
        .json(&body)
        .send()
        .await
    {
        Ok(r) => r,
        Err(e) => {
            let err_msg = format!("请求 AI 接口失败: {}", e);
            let _ = app.emit(
                "ai:error",
                AiStreamError {
                    question_id,
                    request_id,
                    error: err_msg.clone(),
                },
            );
            return Err(err_msg);
        }
    };

    if !resp.status().is_success() {
        let code = resp.status().as_u16();
        let text = resp.text().await.unwrap_or_default();
        let err_msg = format!("AI 接口报错 HTTP {}: {}", code, text.chars().take(240).collect::<String>());
        let _ = app.emit(
            "ai:error",
            AiStreamError {
                question_id,
                request_id,
                error: err_msg.clone(),
            },
        );
        return Err(err_msg);
    }

    let mut stream = resp.bytes_stream();
    let mut buffer = String::new();
    let mut full_content = String::new();

    #[derive(Deserialize)]
    struct SsePayload {
        choices: Vec<SseChoice>,
    }
    #[derive(Deserialize)]
    struct SseChoice {
        delta: Option<SseDelta>,
    }
    #[derive(Deserialize)]
    struct SseDelta {
        content: Option<String>,
    }

    while let Some(chunk_res) = stream.next().await {
        match chunk_res {
            Ok(bytes) => {
                buffer.push_str(&String::from_utf8_lossy(&bytes));
                while let Some(pos) = buffer.find('\n') {
                    let line = buffer[..pos].trim().to_string();
                    buffer.drain(..=pos);
                    if let Some(data) = line.strip_prefix("data:") {
                        let data = data.trim();
                        if data == "[DONE]" {
                            continue;
                        }
                        if let Ok(parsed) = serde_json::from_str::<SsePayload>(data) {
                            if let Some(delta) = parsed
                                .choices
                                .first()
                                .and_then(|c| c.delta.as_ref())
                                .and_then(|d| d.content.as_deref())
                            {
                                if !delta.is_empty() {
                                    full_content.push_str(delta);
                                    let _ = app.emit(
                                        "ai:chunk",
                                        AiStreamChunk {
                                            question_id: question_id.clone(),
                                            request_id: request_id.clone(),
                                            delta: delta.to_string(),
                                        },
                                    );
                                }
                            }
                        }
                    }
                }
            }
            Err(e) => {
                let err_msg = format!("流式读取中断: {}", e);
                let _ = app.emit(
                    "ai:error",
                    AiStreamError {
                        question_id,
                        request_id,
                        error: err_msg.clone(),
                    },
                );
                return Err(err_msg);
            }
        }
    }

    // Save assistant reply to ai_notes
    if !full_content.is_empty() {
        let conn = db.conn.lock().map_err(|e| e.to_string())?;
        conn.execute(
            "INSERT INTO ai_notes (question_id, role, content, model, created_at) VALUES (?1, 'assistant', ?2, ?3, ?4)",
            params![&question_id, &full_content, &cfg.model, now_iso()],
        )
        .map_err(|e| e.to_string())?;
    }

    let _ = app.emit(
        "ai:done",
        AiStreamDone {
            question_id,
            request_id,
            full_content,
            model: cfg.model,
        },
    );
    Ok(())
}

#[derive(Serialize, Clone)]
struct AiWordStreamChunk {
    request_id: String,
    delta: String,
}

#[derive(Serialize, Clone)]
struct AiWordStreamDone {
    request_id: String,
    full_content: String,
    model: String,
}

#[derive(Serialize, Clone)]
struct AiWordStreamError {
    request_id: String,
    error: String,
}

#[tauri::command]
pub async fn ai_teach_word_stream(
    app: AppHandle,
    db: State<'_, DbState>,
    word: String,
    meaning: Option<String>,
    context_sentence: Option<String>,
    request_id: String,
) -> Result<(), String> {
    let cfg = load_ai_config(&db)?;
    let clean_word = word.trim().to_string();
    if clean_word.is_empty() {
        return Err("词汇不能为空".to_string());
    }

    let system_prompt = "\
你是精准高效的 TOEIC 托业词汇私教。请针对用户划选的英文单词或短语，用简洁清晰的中文 Markdown 输出词汇教学卡片（控制在 300~450 字内，直击托业考场高频用法，不要客套废话），严格包含以下 4 个部分：\n\n\
### 1. 核心词义与词性变换\n\
- 给出托业商务语境下最高频的 1–2 个义项，并列出常考同根词（动词 / 名词 / 形容词 / 副词）。\n\n\
### 2. 高效助记\n\
- 优先使用「词根词缀拆解」或「商务场景联想」，给出 1 条一秒记住的助记法。\n\n\
### 3. 常见搭配\n\
- 列出 3–4 个托业真题高频固定搭配（英文短语 + 简短中文释义）。\n\n\
### 4. 常见考点与易混辨析\n\
- 点明 Part 5 / 6 / 7 常见考法（词性题、介词搭配、同义替换或形近词陷阱），必要时附 1 组易混词对比。";

    let mut user_lines = vec![format!("【目标词汇】{}", clean_word)];
    if let Some(m) = meaning.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        user_lines.push(format!("【本地词典释义】{}", m));
    }
    if let Some(ctx) = context_sentence
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        user_lines.push(format!(
            "【出现语境】{}",
            ctx.chars().take(260).collect::<String>()
        ));
    }
    let user_prompt = user_lines.join("\n");

    let client = match build_client_for_feature(&db, ProxyFeature::Ai, |b| {
        b.connect_timeout(Duration::from_secs(15))
    }) {
        Ok(c) => c,
        Err(err_msg) => {
            let _ = app.emit(
                "ai-word:error",
                AiWordStreamError {
                    request_id,
                    error: err_msg.clone(),
                },
            );
            return Err(err_msg);
        }
    };

    let url = format!("{}/chat/completions", cfg.base_url);
    let body = serde_json::json!({
        "model": cfg.model,
        "stream": true,
        "temperature": 0.3,
        "messages": [
            { "role": "system", "content": system_prompt },
            { "role": "user", "content": user_prompt }
        ]
    });

    let resp = match client
        .post(&url)
        .bearer_auth(&cfg.api_key)
        .json(&body)
        .send()
        .await
    {
        Ok(r) => r,
        Err(e) => {
            let err_msg = format!("请求 AI 接口失败: {}", e);
            let _ = app.emit(
                "ai-word:error",
                AiWordStreamError {
                    request_id,
                    error: err_msg.clone(),
                },
            );
            return Err(err_msg);
        }
    };

    if !resp.status().is_success() {
        let code = resp.status().as_u16();
        let text = resp.text().await.unwrap_or_default();
        let err_msg = format!(
            "AI 接口报错 HTTP {}: {}",
            code,
            text.chars().take(240).collect::<String>()
        );
        let _ = app.emit(
            "ai-word:error",
            AiWordStreamError {
                request_id,
                error: err_msg.clone(),
            },
        );
        return Err(err_msg);
    }

    let mut stream = resp.bytes_stream();
    let mut buffer = String::new();
    let mut full_content = String::new();

    #[derive(Deserialize)]
    struct SsePayload {
        choices: Vec<SseChoice>,
    }
    #[derive(Deserialize)]
    struct SseChoice {
        delta: Option<SseDelta>,
    }
    #[derive(Deserialize)]
    struct SseDelta {
        content: Option<String>,
    }

    while let Some(chunk_res) = stream.next().await {
        match chunk_res {
            Ok(bytes) => {
                buffer.push_str(&String::from_utf8_lossy(&bytes));
                while let Some(pos) = buffer.find('\n') {
                    let line = buffer[..pos].trim().to_string();
                    buffer.drain(..=pos);
                    if let Some(data) = line.strip_prefix("data:") {
                        let data = data.trim();
                        if data == "[DONE]" {
                            continue;
                        }
                        if let Ok(parsed) = serde_json::from_str::<SsePayload>(data) {
                            if let Some(delta) = parsed
                                .choices
                                .first()
                                .and_then(|c| c.delta.as_ref())
                                .and_then(|d| d.content.as_deref())
                            {
                                if !delta.is_empty() {
                                    full_content.push_str(delta);
                                    let _ = app.emit(
                                        "ai-word:chunk",
                                        AiWordStreamChunk {
                                            request_id: request_id.clone(),
                                            delta: delta.to_string(),
                                        },
                                    );
                                }
                            }
                        }
                    }
                }
            }
            Err(e) => {
                let err_msg = format!("流式读取中断: {}", e);
                let _ = app.emit(
                    "ai-word:error",
                    AiWordStreamError {
                        request_id,
                        error: err_msg.clone(),
                    },
                );
                return Err(err_msg);
            }
        }
    }

    let _ = app.emit(
        "ai-word:done",
        AiWordStreamDone {
            request_id,
            full_content,
            model: cfg.model,
        },
    );
    Ok(())
}
