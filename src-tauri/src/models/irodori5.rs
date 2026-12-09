use serde_json::{json, Value};

use super::irodori::{base_message, finish_request};
use super::*;

/// Aratako's Irodori-TTS v5-Small (`irodori-tts-v5`, speech.cpp 0.15.0+). It shares the codec, and so the voice
/// files, with v4, but reads English `[...]` tags and seven scoped tags instead of emoji, and splits the caption into a
/// voice caption and a style caption (D-62).
pub struct Irodori5Adapter;

/// The scoped tags v5 knows, each written `<name>…</name>`; the UI's copy is `SCOPED_TAGS` in `src/lib/text.ts` and
/// the palette's `scoped` category in `assets/tags/irodori5.json` (D-62).
const SCOPED_TAGS: [&str; 7] = ["soft", "whisper", "slow", "fast", "forceful", "emphasis", "stress"];

/// The byte ranges of `open`…`close` in `text`, each including both delimiters; an unclosed `open` ends the scan.
fn spans<'a>(text: &'a str, open: &'a str, close: &'a str) -> impl Iterator<Item = (usize, usize)> + 'a {
    let mut from = 0;
    std::iter::from_fn(move || {
        let s = from + text[from..].find(open)?;
        let e = s + open.len() + text[s + open.len()..].find(close)? + close.len();
        from = e;
        Some((s, e))
    })
}

/// Removes `<|speaker:N|>` tokens, which v5 would read aloud.
fn strip_speaker_tokens(text: &str) -> (String, usize) {
    let mut out = String::with_capacity(text.len());
    let mut last = 0;
    let mut removed = 0;
    for (s, e) in spans(text, "<|speaker:", "|>") {
        out.push_str(&text[last..s]);
        last = e;
        removed += 1;
    }
    out.push_str(&text[last..]);
    (out.trim().to_string(), removed)
}

/// `[...]` tags with letters other than ASCII, which v5 is not trained to read (its tags are English).
fn non_english_tags(text: &str) -> Vec<&str> {
    spans(text, "[", "]").map(|(s, e)| &text[s..e]).filter(|t| !t.is_ascii()).collect()
}

/// `<name>` / `</name>` that are not one of [`SCOPED_TAGS`]: v5 reads them as text.
fn unknown_scoped_tags(text: &str) -> Vec<&str> {
    spans(text, "<", ">")
        .map(|(s, e)| &text[s..e])
        .filter(|t| {
            let name = t[1..t.len() - 1].trim_start_matches('/');
            !name.is_empty()
                && name.chars().all(|c| c.is_ascii_alphabetic() || c == '_' || c == '-')
                && !SCOPED_TAGS.contains(&name)
        })
        .collect()
}

/// v4's emoji tags (`assets/tags/irodori-emoji.json`: the pictographs block, ⏸️ and ⏩), which v5 no longer reads as
/// directions. Symbols such as ♪ and ☆, common in scripts, are not counted.
fn has_v4_emoji(text: &str) -> bool {
    text.chars().any(|c| matches!(c as u32, 0x1F000..=0x1FAFF | 0x23E9..=0x23FA))
}

/// The first three items, and how many more.
fn abbrev(items: &[&str]) -> String {
    let mut s = items.iter().take(3).copied().collect::<Vec<_>>().join(" ");
    if items.len() > 3 {
        s.push_str(&format!(" ほか{}個", items.len() - 3));
    }
    s
}

impl ModelAdapter for Irodori5Adapter {
    fn id(&self) -> &'static str {
        "irodori5"
    }
    fn display_name(&self) -> &'static str {
        "Irodori-TTS v5"
    }
    fn voice_family(&self) -> &'static str {
        "irodori"
    }
    fn capabilities(&self) -> Capabilities {
        Capabilities {
            tag_syntax: "brackets",
            tag_palette: "irodori5",
            design_prompt: "voice_caption",
            instructions: true,
            speed: true,
            multi_speaker: false,
            multi_speaker_reliable: false,
            voice_needs_transcript: false,
            voice_accepts_wav: true,
            sample_rate: 48_000,
            max_seconds_per_request: 60.0,
            license_note: "v5-Small: MIT",
        }
    }
    fn option_schema(&self) -> Vec<OptionSpec> {
        vec![
            OptionSpec::text(
                "instructions",
                "話し方の説明",
                "Style caption: 感情・テンポ・語り口など発話全体の話し方（日本語か英語）",
            ),
            OptionSpec::num("speed", "話速", "float", json!(1.0), 0.25, 4.0, 0.05, "長さを割る値（1.2で速く）"),
            OptionSpec::num("steps", "ステップ数", "int", json!(40), 1.0, 100.0, 1.0, "既定40。減らすと速いが粗くなる"),
            OptionSpec::num(
                "duration_scale",
                "長さ倍率",
                "float",
                json!(1.0),
                0.1,
                4.0,
                0.05,
                "予測長に掛ける（1.1〜1.2でゆったり。secondsとは併用不可）",
            ),
            OptionSpec::num("seconds", "固定秒数", "float", Value::Null, 0.5, 60.0, 0.1, "予測の代わりに長さを固定"),
            OptionSpec::flag("keep_tail", "末尾を残す", false, "無音で切らず全長を残す"),
            OptionSpec::num("cfg_scale_tag", "CFG タグ", "float", json!(5.0), 0.0, 10.0, 0.1, "上げるとタグが強く効く"),
            OptionSpec::num(
                "cfg_scale_instructions",
                "CFG 話し方",
                "float",
                json!(5.0),
                0.0,
                10.0,
                0.1,
                "上げると話し方の説明が強く効く",
            ),
            OptionSpec::num(
                "cfg_scale_voice_caption",
                "CFG 声の説明",
                "float",
                json!(3.0),
                0.0,
                10.0,
                0.1,
                "上げると声の説明に近づく（ボイスなしのとき）",
            ),
            OptionSpec::num(
                "cfg_scale_text",
                "CFG テキスト",
                "float",
                json!(3.0),
                0.0,
                10.0,
                0.1,
                "読み飛ばしや誤読が出るとき少し上げる",
            ),
            OptionSpec::num(
                "cfg_scale_speaker",
                "CFG 話者",
                "float",
                json!(5.0),
                0.0,
                10.0,
                0.1,
                "参照音声への寄せ方。下げるとタグや話し方が効きやすい",
            ),
            OptionSpec::num(
                "speaker_kv_scale",
                "話者追従",
                "float",
                json!(1.0),
                0.0,
                4.0,
                0.05,
                "1より大きいと参照音声に近づく",
            ),
        ]
    }
    fn build_request(&self, req: &LineRequest) -> Result<BuiltRequest, AdapterError> {
        check_family(self, req)?;
        let (text, removed) = strip_speaker_tokens(&req.text);
        if text.is_empty() {
            return Err(AdapterError::EmptyText);
        }
        let mut warnings = Vec::new();
        if removed > 0 {
            warnings.push(format!("Irodori v5 は話者トークンを読まないため {removed} 個を取り除きました"));
        }
        // Tags written for another model are sent as they are, with a notice (D-62).
        let jp = non_english_tags(&text);
        if !jp.is_empty() {
            warnings.push(format!("Irodori v5 のタグは英語で書きます。効かない可能性があります: {}", abbrev(&jp)));
        }
        let unknown = unknown_scoped_tags(&text);
        if !unknown.is_empty() {
            warnings.push(format!(
                "Irodori v5 が知らない <..> タグは文字として読まれる可能性があります: {}",
                abbrev(&unknown)
            ));
        }
        if has_v4_emoji(&text) {
            warnings.push("Irodori v5 は絵文字タグを読みません。英語の [..] タグを使ってください".into());
        }

        let mut msg = base_message(req, text);
        // The voice caption describes the voice of `voice none` only; the worker refuses it with a reference.
        if let Some(p) = req.design_prompt.as_deref().map(str::trim).filter(|p| !p.is_empty()) {
            if req.voice.is_none() {
                msg.insert("voice_caption".into(), p.into());
            } else {
                warnings.push("ボイスファイルを使うため、声の説明は送りませんでした".into());
            }
        }
        let mut opts = req.options.clone();
        if req.voice.is_some() {
            opts.remove("cfg_scale_voice_caption");
        }
        warnings.extend(finish_request(&self.option_schema(), opts, &mut msg, "Irodori v5"));
        Ok(BuiltRequest { msg, warnings })
    }
    fn prepare_voice(&self, b: &VoiceBuild) -> Result<Vec<String>, AdapterError> {
        // Same codec as v4: `speech voice` writes a file every Irodori model reads.
        IrodoriAdapter.prepare_voice(b)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn req(text: &str) -> LineRequest {
        LineRequest { text: text.into(), ..Default::default() }
    }

    #[test]
    fn keeps_tags_and_strips_speakers() {
        let b = Irodori5Adapter
            .build_request(&req("<|speaker:0|>[calm, measured narration]こんにちは。<whisper>内緒。</whisper>"))
            .unwrap();
        assert_eq!(b.msg["text"], "[calm, measured narration]こんにちは。<whisper>内緒。</whisper>");
        assert_eq!(b.msg["voice"], "none");
        assert_eq!(b.warnings.len(), 1);
    }

    #[test]
    fn warns_about_other_models_tags() {
        let b = Irodori5Adapter.build_request(&req("[寂しそうに]またね🤭。<shout>おい</shout>[pause]")).unwrap();
        assert!(Irodori5Adapter.build_request(&req("[cheerful]いいね♪ ☆")).unwrap().warnings.is_empty());
        assert_eq!(b.msg["text"], "[寂しそうに]またね🤭。<shout>おい</shout>[pause]");
        let w = b.warnings.join("\n");
        assert!(w.contains("[寂しそうに]") && !w.contains("[pause]"));
        assert!(w.contains("<shout>") && w.contains("</shout>"));
        assert!(w.contains("絵文字"));
        assert!(Irodori5Adapter.build_request(&req("a < b > c")).unwrap().warnings.is_empty());
    }

    #[test]
    fn captions() {
        let mut r = req("[cheerful]おはよう。");
        r.design_prompt = Some("低めの成人男性の声".into());
        r.options = serde_json::from_str(r#"{"instructions":" 明るく元気に ","cfg_scale_tag":7,"steps":4.4}"#).unwrap();
        let b = Irodori5Adapter.build_request(&r).unwrap();
        assert_eq!(b.msg["voice_caption"], "低めの成人男性の声");
        assert_eq!(b.msg["instructions"], "明るく元気に");
        assert_eq!(b.msg["cfg_scale_tag"], 7.0);
        assert_eq!(b.msg["steps"], 4);
        assert!(b.warnings.is_empty());

        // With a voice file the voice caption is left out, as the worker refuses it.
        r.voice = Some("me".into());
        r.voice_family = Some("irodori".into());
        r.options = serde_json::from_str(r#"{"instructions":"","cfg_scale_voice_caption":4}"#).unwrap();
        let b = Irodori5Adapter.build_request(&r).unwrap();
        assert!(!b.msg.contains_key("voice_caption") && !b.msg.contains_key("cfg_scale_voice_caption"));
        assert!(!b.msg.contains_key("instructions"));
        assert_eq!(b.warnings.len(), 1);
    }

    #[test]
    fn shares_irodori_voices() {
        let mut r = req("はい。");
        r.voice = Some("me".into());
        r.voice_family = Some("irodori".into());
        assert!(Irodori5Adapter.build_request(&r).is_ok());
        r.voice_family = Some("drama3".into());
        assert!(matches!(Irodori5Adapter.build_request(&r), Err(AdapterError::VoiceFamily { .. })));
    }

    #[test]
    fn seconds_up_to_a_minute() {
        let mut r = req("長い段落。");
        r.options = serde_json::from_str(r#"{"seconds":90,"duration_scale":1.2}"#).unwrap();
        let b = Irodori5Adapter.build_request(&r).unwrap();
        assert_eq!(b.msg["seconds"], 60.0);
        assert!(!b.msg.contains_key("duration_scale"));
    }
}
