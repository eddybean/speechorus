# Speechorus

[![CI](https://github.com/eddybean/speechorus/actions/workflows/ci.yml/badge.svg)](https://github.com/eddybean/speechorus/actions/workflows/ci.yml)
[![Latest release](https://img.shields.io/github/v/release/eddybean/speechorus)](https://github.com/eddybean/speechorus/releases/latest)
[![Downloads](https://img.shields.io/github/downloads/eddybean/speechorus/total)](https://github.com/eddybean/speechorus/releases)
[![License: PolyForm Noncommercial 1.0.0](https://img.shields.io/badge/license-PolyForm%20Noncommercial%201.0.0-blue)](LICENSE.md)
![Platform: Windows 10/11](https://img.shields.io/badge/platform-Windows%2010%2F11-0078D6)
![Built with Tauri 2](https://img.shields.io/badge/Tauri-2-24C8DB?logo=tauri&logoColor=white)

A lightweight Japanese TTS studio (Tauri 2 + React) that uses [speech.cpp](https://github.com/nyosegawa/speech.cpp) as its engine.
The main model is **Drama-3-Japanese** (`StudioYebisu-ship-it/Drama-3-Japanese-speech-cpp-gguf`). **Irodori-TTS** (v4.1 and v5, v5 with speech.cpp 0.15.0 or later) is also supported, and you can switch between them.

![Speechorus main window: cast, script lines with emoji acting tags, the tag palette and the takes of the selected line](docs/images/main-window.png)

- Script editor: cast per line, drag to reorder, multi-select, auto-split on paste, Undo/Redo, txt/csv import (`キャラ,テキスト`)
- Highlighting of acting tags `[驚いて]` and `<|speaker:N|>`, and a tag palette per model (Drama-3 from TAG_LIST.md, Irodori v4 emoji, Irodori v5 English tags with Japanese labels, suggestions and scoped tags such as `<whisper>`; the NSFW tags are hidden by default)
- Takes: N per line, seeds (random / fixed / sequential), favorite (☆), select, re-generate with the same seed, warning when a take hits the length limit
- Batch generation (selected lines, lines without a take, all lines), sequential queue with progress and cancel
- Voice library: reference WAV → automatic transcription by ASR (qwen3-asr-0.6b) → `speech voice` creates a `.voice.gguf`
- Scenes: per line (each cast uses its own voice), or a single request with `<|speaker:N|>` (the cast voices are merged automatically)
- Export: one WAV per line (filename template with serial numbers) / combined WAV (with silence before and after) / SRT / txt
- **Model catalog**: download Drama-3-Japanese (Q4_K/Q5_K + sidecar), Irodori-TTS (v4.1-mf, v4.1, v4-Large, v5) and Qwen3-ASR from inside the app (resumable, SHA-256 checked, license consent, VRAM-based recommendation, profile created automatically). Catalog: `assets/models/catalog.json`
- Model profiles: speech.exe (can be downloaded from the official release), GGUF (or a catalog name), device, environment variables; checks for the sidecar and the VRAM needed
- System protection: before a model is loaded, checks that it fits in the free VRAM (or memory) and asks, or refuses at the strictest level (設定 → システム保護)

## Voice samples

Made with Drama-3-Japanese (Q4_K, speech.cpp 0.11.2, Vulkan) from a voice design prompt alone: no reference audio, `voice none`. The text sent is the prompt as a leading `[...]` cue, then the line. Each was picked from three seeds, then trimmed and loudness-normalized. The players are short videos of the same audio; the MP3 files are in [docs/samples/](docs/samples/).

### Female, calm

`[落ち着いた25歳の女性。]` こんにちは。今日はいいお天気ですね。午後から少し、散歩に出かけてみませんか？ (seed 1, [MP3](docs/samples/female-calm.mp3))

https://github.com/user-attachments/assets/b9244a82-b5ed-42e3-b30e-b7e876fb8f12

### Female, bright

`[明るく元気な10代後半の女の子。]` おはよう！ねえ聞いて、駅前に新しいパン屋さんができたんだって。帰りに寄っていこうよ！ (seed 1, [MP3](docs/samples/female-bright.mp3))

https://github.com/user-attachments/assets/ec2cad42-5c78-443a-b796-976b1a80770c

### Female, narrator

`[穏やかで優しい声の30代の女性ナレーター。]` むかしむかし、ある山のふもとに、小さな村がありました。村の人たちは、毎朝早くから畑に出て働いていました。 (seed 2, [MP3](docs/samples/female-narrator.mp3))

https://github.com/user-attachments/assets/3ff76005-7c61-43f1-b03e-50bac805b1a8

### Male, calm

`[落ち着いた低い声の40代の男性。]` 本日の打ち合わせは以上です。資料は後ほど共有しますので、お時間のあるときにご確認ください。 (seed 3, [MP3](docs/samples/male-calm.mp3))

https://github.com/user-attachments/assets/cb90d8f4-d506-4473-a5e6-5358e8245c06

### Male, bright

`[爽やかで快活な20代の男性。]` お待たせ！ごめん、電車が少し遅れちゃってさ。じゃあ、さっそく行こうか。 (seed 2, [MP3](docs/samples/male-bright.mp3))

https://github.com/user-attachments/assets/c5b2c0d3-ca1f-41c1-86c7-f016f41f1c33

### Male, older

`[渋く穏やかな60代の男性。]` 焦ることはない。ゆっくりでいいから、自分の足で一歩ずつ進んでいけばいいんだ。 (seed 2, [MP3](docs/samples/male-elder.mp3))

https://github.com/user-attachments/assets/164e6190-dff6-4798-bc6b-a0987122e47b

The samples are output of the Drama-3-Japanese weights, which are under the [Fish Audio Community License 1.0](https://huggingface.co/StudioYebisu-ship-it/Drama-3-Japanese-speech-cpp-gguf/blob/main/LICENSE) (non-commercial research and personal use). Built with Fish Audio.

## Installation

1. Open the [Releases page](https://github.com/eddybean/speechorus/releases) and download `Speechorus_X.Y.Z_x64-setup.exe` from the latest release.
2. Optionally check the download against `SHA256SUMS.txt` from the same release:
   ```powershell
   Get-FileHash .\Speechorus_X.Y.Z_x64-setup.exe -Algorithm SHA256
   ```
3. Run the installer. It is not code-signed, so Windows SmartScreen may warn you: choose "More info", then "Run anyway".
4. Start Speechorus and press モデル in the left rail. Download `speech.exe` and a model from there (or point a profile at files you already have).

To update, run the installer of the newer version over the current one. Your settings, voice library and projects are kept.

## Requirements

- Windows 10/11 with WebView2
- The official Windows release of speech.cpp v0.11.2 or later (Vulkan build)
- Drama-3-Japanese Q4_K/Q5_K: **Vulkan only** (`GGML_VK_DISABLE_F16/COOPMAT/COOPMAT2=1`, set on profiles by default). CUDA is not supported. Plan for about 23.5 GiB of VRAM.
- Keep `.gguf.json` next to the `.gguf` file

The app does not ship any GGUF files. Enter their paths on the モデル screen (left rail).

## Development

```sh
npm install                # also installs the pre-commit hook (husky + lint-staged)
npm run tauri dev          # development
npm test                   # vitest
npm run test:rust          # cargo test (mock worker)
npm run lint               # tsc + Oxlint
npm run lint:rust          # clippy (-D warnings)
npm run format             # Oxfmt (format:check to check only)
npm run format:rust        # rustfmt (format:rust:check to check only)
npm run check              # every format check, lint and test above, in one go
npm run deps:update        # update npm and Cargo dependencies (newest compatible, at least 7 days old)
npm run deps:check         # npm registry signatures and the release age of the crates in Cargo.lock
npx tauri build --no-bundle
```

CI (`.github/workflows/ci.yml`) runs the same checks on every pull request into `main` and every push to `main`. Run `npm run check` before you push anyway. The pre-commit hook formats and lints only the staged files (Oxlint `--fix`, Oxfmt, rustfmt); skip it with `git commit --no-verify` when you need to.

Dependencies are held to versions published at least 7 days ago, and install scripts run only for packages approved in `package.json` `allowScripts` (`.npmrc`; needs npm 11.19+). Crates in `Cargo.lock` are checked the same way by `scripts/cargo-release-age.mjs`. See [D-43](docs/decisions/D-43-supply-chain.md).

`speech.exe` is looked up in this order: the `SPEECHORUS_SPEECH` environment variable, next to the executable (`speech/speech.exe`, `speech.exe`), then `.engine/speech.exe` (for development).

E2E tests against the real engine (only when the environment variables are set):

```sh
VS_SPEECH_EXE=.engine/speech.exe VS_DRAMA_MODEL=path/to/Drama-35B-A3B-Japanese-v3-Q4_K.gguf VS_IRODORI_MODEL=irodori-tts-mf VS_IRODORI5_MODEL=irodori-tts-v5 \
  cargo test --manifest-path src-tauri/Cargo.toml --test real_engine -- --nocapture
```

## Documentation

- [docs/architecture.md](docs/architecture.md): how the app is built
- [docs/decisions/](docs/decisions/README.md): decision records (why things are the way they are, and what was tried and rejected)
- [Issues](https://github.com/eddybean/speechorus/issues): known gaps, deferred features and planned work
- [docs/engine-protocol.md](docs/engine-protocol.md): speech.cpp worker protocol and measurements (memory, time, known limitations)

## License

The code is licensed under the [PolyForm Noncommercial License 1.0.0](LICENSE.md) (`PolyForm-Noncommercial-1.0.0`). You may use, change and share it for any noncommercial purpose; commercial use needs a separate license from the author.

Third-party parts keep their own licenses:

- Libraries (npm and Rust crates): MIT, Apache-2.0, BSD, ISC, Zlib, Unicode-3.0 and similar permissive licenses, plus a few MPL-2.0 crates that Tauri uses (`cssparser`, `selectors` and others) and `webpki-roots` (CDLA-Permissive-2.0).
- speech.cpp (the engine, not bundled): MIT.
- Model weights (not bundled; downloaded by the user): Drama-3 uses the Fish Audio Community License, Irodori-TTS v4.1 and v5 use MIT, and v4-Large uses the Gemma Terms of Use.
- The Irodori-TTS v5 tag lists (`assets/tags/irodori5.json`, `assets/tags/irodori5-suggest.json`) are taken from the documentation of [Aratako/Irodori-TTS](https://github.com/Aratako/Irodori-TTS) (`docs/tags.csv`, `docs/inference.md`): MIT License, Copyright (c) 2026 Aratako.
