import { confirm } from "@tauri-apps/plugin-dialog";

/**
 * Asks OK/Cancel in a native dialog and resolves to the answer. Always await it before acting: the dialog plugin
 * replaces `window.confirm` with an async one, whose Promise is truthy, so `if (!confirm(…)) return` went ahead at
 * once whatever was pressed (D-63). Oxlint's `no-alert` keeps the globals out.
 */
export function askConfirm(message: string): Promise<boolean> {
  return confirm(message, { title: "Speechorus", kind: "warning", okLabel: "OK", cancelLabel: "キャンセル" });
}
