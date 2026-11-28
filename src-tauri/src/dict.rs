use rusqlite::{Connection, OptionalExtension};

#[derive(Debug, Clone, Default)]
pub struct DictHit {
    pub phonetic: String,
    pub translation: String,
}

fn query_direct(conn: &Connection, key: &str) -> Option<(String, String, String)> {
    conn.query_row(
        "SELECT phonetic, translation, lemma FROM bank.dict_entries WHERE word_lower = ?1",
        [key],
        |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?, r.get::<_, String>(2)?)),
    )
    .optional()
    .ok()
    .flatten()
}

/// Instant O(log N) SQLite PRIMARY KEY lookup against `bank.dict_entries` (~60k+ ECDICT + TOEIC phrases),
/// with exact ECDICT lemma resolution + English inflection fallback.
pub fn lookup_in_bank(conn: &Connection, raw_word: &str) -> Option<DictHit> {
    let clean = raw_word
        .trim()
        .trim_matches(|c: char| !c.is_ascii_alphanumeric() && c != '-' && c != '\'')
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
        .to_lowercase();
    if clean.is_empty() {
        return None;
    }

    // 1. Direct hit
    if let Some((mut phonetic, mut trans, lemma)) = query_direct(conn, &clean) {
        if (trans.is_empty() || phonetic.is_empty()) && !lemma.is_empty() {
            if let Some((l_ph, l_tr, _)) = query_direct(conn, &lemma) {
                if phonetic.is_empty() {
                    phonetic = l_ph;
                }
                if trans.is_empty() {
                    trans = l_tr;
                }
            }
        }
        if !trans.is_empty() || !phonetic.is_empty() {
            return Some(DictHit {
                phonetic,
                translation: trans,
            });
        }
    }

    // 2. Common inflection fallback
    let mut candidates: Vec<String> = Vec::new();
    if let Some(stem) = clean.strip_suffix("ies") {
        candidates.push(format!("{}y", stem));
    }
    if let Some(stem) = clean.strip_suffix("ied") {
        candidates.push(format!("{}y", stem));
    }
    if let Some(stem) = clean.strip_suffix("es") {
        candidates.push(stem.to_string());
    }
    if let Some(stem) = clean.strip_suffix('s') {
        candidates.push(stem.to_string());
    }
    if let Some(stem) = clean.strip_suffix("ed") {
        candidates.push(stem.to_string());
        candidates.push(format!("{}e", stem));
        if stem.len() >= 2 {
            let b = stem.as_bytes();
            if b[b.len() - 1] == b[b.len() - 2] {
                candidates.push(stem[..stem.len() - 1].to_string());
            }
        }
    }
    if let Some(stem) = clean.strip_suffix("ing") {
        candidates.push(stem.to_string());
        candidates.push(format!("{}e", stem));
        if stem.len() >= 2 {
            let b = stem.as_bytes();
            if b[b.len() - 1] == b[b.len() - 2] {
                candidates.push(stem[..stem.len() - 1].to_string());
            }
        }
    }
    if let Some(stem) = clean.strip_suffix("ly") {
        candidates.push(stem.to_string());
    }

    for cand in candidates {
        if let Some((phonetic, trans, _)) = query_direct(conn, &cand) {
            if !trans.is_empty() || !phonetic.is_empty() {
                return Some(DictHit {
                    phonetic,
                    translation: trans,
                });
            }
        }
    }

    None
}
