# D-62 Irodori-TTS v5 is an adapter of its own that shares Irodori's voices, sends tags as written and splits the caption

- **Status**: Accepted (2026-12-09)
- **Code**: `src-tauri/src/models/irodori5.rs`, `src-tauri/src/models/mod.rs` (`voice_family`),
  `src-tauri/src/downloads.rs` (`merge_speech`), `assets/tags/irodori5.json`, `assets/tags/irodori5-suggest.json`,
  `src/features/tags/TagPalette.tsx`, `src/lib/text.ts` (`SCOPED_TAGS`, `wrapScoped`), `src/features/cast/CastPanel.tsx`

## Context

speech.cpp 0.15.0 runs Aratako's Irodori-TTS v5-Small as `irodori-tts-v5`. Its worker reports the same
`architecture` (`irodori-tts`) as v4, and v4's `.voice.gguf` files load in it (same codec; checked on the real
engine). Otherwise it is another model to write for:

- Emoji no longer direct anything. Tags are free-form English descriptions in `[...]`, like Drama-3's brackets but in
  English (`[calm, measured narration]`, `[soft breathy giggle]`, `[pause]`), plus seven scoped tags that enclose the
  words they act on: `<soft> <whisper> <slow> <fast> <forceful> <emphasis> <stress>`. Text without tags is read flatly.
- v4's one caption is split in two: `voice_caption` (who speaks; only with `voice none`, the worker refuses it with a
  reference) and `instructions`, the style caption (how it is spoken; with any voice).
- One request speaks up to 60 s; the library speaks a paragraph as its first sentence and the rest continuing it.
- It can continue a preceding recording (`original_text` and audio `chunk`s before `synthesize`).

## Decision

- **A separate adapter, `irodori5`**, rather than a mode of `irodori`: the tag syntax, palette, options, caption mapping
  and length limit all differ, and `irodori` strips `[..]` cues (D-04), which v5 needs. Adapters get a
  `voice_family()`; `irodori5` reports `irodori`, so the voice library, the cast voice list and the family check treat v4
  and v5 voices as one family. Voices are still recorded per family, not per adapter.
- **Tags are sent as written.** Japanese `[..]` cues (written for Drama-3), emoji (v4) and `<..>` that are not one of
  the seven scoped tags get a notice, but the text is not changed: the user decides, and v5's own normalizer handles
  them without an error. Only `<|speaker:N|>` is removed, as it would be read aloud.
- **Captions**: the cast's description is the voice caption, sent only with `voice none` (with a voice file it is left
  out with a notice). The style caption is the cast's `instructions` option, shown as a second field of the cast, and a
  line overrides it through its option overrides. No project format change is needed.
- **Palette**: a curated list of about 150 frequent descriptions from the official `tags.csv` and guide (MIT, Aratako)
  with Japanese labels, in categories, NSFW hidden by default; the free-input field suggests the frequent descriptions
  of tiers 1 and 2 (sexual ones only when NSFW tags are shown), loaded on first use. A scoped tag from the palette
  encloses the selection, or the whole line when nothing is selected, since `<soft>`, `<whisper>` and `<slow>` are most
  often used on a whole utterance.
- **Old speech.exe**: a `speechPull` model that the installed speech.exe does not list (`irodori-tts-v5` before 0.15.0)
  is shown as unsupported with a hint to update speech.cpp, instead of failing at download.
- **Continuation is not used yet** ([#70](https://github.com/eddybean/speechorus/issues/70)). Lines are generated independently; a long passage can go in one line.

## Alternatives not taken

- One `irodori` adapter that switches on the model: the worker's `architecture` does not tell v4 from v5, and every
  capability would become conditional.
- Stripping or translating Drama-3/v4 tags for v5: silent rewriting of the user's text, and a translation of Japanese
  cues into English tags would be a guess.
- Inserting only an opening scoped tag: an unclosed scoped tag applies to the rest of the text, which is rarely meant.
- The whole `tags.csv` (17,000 descriptions) in the palette, or no Japanese labels: too long to browse, and the labels
  are what makes English tags usable for a Japanese UI.

## Consequences

- v4 voices work on v5 and the other way round; a Drama-3 voice is still refused.
- The voice description of a cast with a voice file is ignored on v5 (on v4 it was sent as instructions).
- When v5-Small-MF is released (no voice caption, no guidance options) it needs its own capabilities ([#71](https://github.com/eddybean/speechorus/issues/71)).
