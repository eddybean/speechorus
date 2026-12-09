# D-63 Confirmations go through `askConfirm` and are awaited; `window.confirm` is banned

- **Status**: Accepted (2026-12-10)
- **Code**: `src/lib/dialog.ts` (`askConfirm`), `.oxlintrc.json` (`no-alert`), its callers in `src/store/app.ts`,
  `src/features/models/ModelManager.tsx`, `src/features/voices/VoiceLibrary.tsx`, `VoiceDesigner.tsx`,
  `src/features/project/fileOps.ts`

## Context

The UI asked before destructive steps with `if (!confirm(…)) return`. In a plain browser that blocks until the
user answers. In the app it does not: `tauri-plugin-dialog` injects a script that replaces `window.alert` and
`window.confirm` with async versions, so `confirm` returns a Promise, which is always truthy. Every confirmation
went ahead at once while the dialog was still open, and the answer was thrown away:

- モデル管理's 削除 removed the profile and saved `settings.json` before OK or Cancel, so it was gone for good.
- ボイス 削除 deleted the voice the same way.
- New / open / recent project dropped unsaved changes without waiting.
- speech.cpp の導入 started the download, and the memory check (D-58) started the engine despite a Cancel.
- Fixing a design candidate that ASR said was cut short (VoiceDesigner) went ahead.

The unit tests did not see it, because jsdom's `window.confirm` is synchronous and the tests stubbed it as such.

## Decision

All confirmations call `askConfirm(message)` from `src/lib/dialog.ts`, which wraps the dialog plugin's own
`confirm` (title, warning icon, OK / キャンセル) and returns `Promise<boolean>`; callers `await` it before acting.
Oxlint's `no-alert` rule rejects `alert`, `confirm` and `prompt`, bare or on `window`, so the global cannot come
back by accident. Tests mock `../lib/dialog` and resolve the answer themselves.

## Rejected

- **`await confirm(…)` on the global**: works only while the plugin's injected override is there, reads like the
  synchronous browser call, and is the exact form that hid this bug.
- **An in-app React modal**: more code for the same OK/Cancel, and the native dialog is already what the plugin
  shows for the file pickers.

## Consequences

Any handler that confirms must be `async`. A new confirmation uses `askConfirm`; the lint rule enforces it.
