// Model profiles: speech.exe, GGUF (or catalog name), device, env; check, start, switch.
import { useEffect, useState } from "react";
import { open } from "@tauri-apps/plugin-dialog";
import { askConfirm } from "../../lib/dialog";
import { ipc } from "../../lib/ipc";
import type { Json, ModelProfile } from "../../lib/types";
import { useApp } from "../../store/app";
import { Page } from "../../app/Page";
import { uid } from "../../lib/text";

type Devices = Awaited<ReturnType<typeof ipc.listDevices>>["devices"];
type Catalog = Awaited<ReturnType<typeof ipc.modelCatalog>>["models"];

const gib = (b: number) => (b / 2 ** 30).toFixed(1) + " GiB";

/** A GGUF path rather than a speech.cpp catalog name (the same test as `tools::is_path`). */
export const isModelPath = (m: string) => /\.gguf$/i.test(m) || m.includes("/") || m.includes("\\");

/**
 * Whether a catalog name (`NAME` or `NAME:TYPE`) is in speech.cpp's model folder; `null` for a path, an empty
 * field or a name the catalog does not list. Starting a model that is not fetched fails: downloads are explicit (D-59).
 */
export function fetchedState(catalog: Catalog, model: string): "fetched" | "missing" | null {
  if (!model || isModelPath(model)) return null;
  const [name, type] = model.split(":");
  const m = catalog.find((x) => x.name === name);
  const f = m?.files.find((x) => x.type === (type ?? m.type));
  return f ? (f.fetched ? "fetched" : "missing") : null;
}

/** speech.cpp's names of the Irodori models an adapter runs: `irodori-tts-v5…` for v5, the others for v4. */
export function isIrodoriModel(name: string, adapter: string): boolean {
  if (!name.startsWith("irodori")) return false;
  return name.startsWith("irodori-tts-v5") === (adapter === "irodori5");
}

/** The fetched Irodori models of an adapter, as the value to put in a profile and a label. */
export function fetchedIrodori(catalog: Catalog, adapter = "irodori") {
  return catalog
    .filter((m) => isIrodoriModel(m.name, adapter))
    .flatMap((m) =>
      m.files
        .filter((f) => f.fetched)
        .map((f) => {
          const value = f.type === m.type ? m.name : `${m.name}:${f.type}`;
          return { value, label: `${value} (${(f.size / 1e9).toFixed(2)} GB)`, path: f.path };
        }),
    );
}

export function ModelManager() {
  const settings = useApp((s) => s.settings)!;
  const adapters = useApp((s) => s.adapters);
  const engine = useApp((s) => s.engine);
  // The page stays mounted while hidden, so free VRAM is read again each time it is shown.
  const shown = useApp((s) => s.view === "models");
  const [sel, setSel] = useState(settings.activeProfileId ?? settings.profiles[0]?.id ?? "");
  const [devices, setDevices] = useState<Devices>([]);
  const [catalog, setCatalog] = useState<Catalog>([]);
  const [check, setCheck] = useState<{ path: string; info: Record<string, Json>; sidecar: boolean } | string | null>(
    null,
  );
  const [version, setVersion] = useState("");
  const app = useApp.getState;
  // The chosen profile may be gone (deleted from elsewhere while the page was hidden): fall back to the active one.
  const prof =
    settings.profiles.find((p) => p.id === sel) ??
    settings.profiles.find((p) => p.id === settings.activeProfileId) ??
    settings.profiles[0];
  const adapter = adapters.find((a) => a.id === prof?.adapter);

  useEffect(() => {
    if (!shown) return;
    ipc
      .listDevices()
      .then((d) => setDevices(d.devices))
      .catch(() => setDevices([]));
  }, [settings.speechExe, shown]);
  // Read again when a download finishes, so the model shows as fetched.
  const finished = useApp((s) => Object.values(s.downloads).filter((d) => d.phase === "done").length);
  const starting = useApp((s) => s.engineStarting);
  useEffect(() => {
    ipc
      .modelCatalog()
      .then((c) => setCatalog(c.models.filter((m) => m.task === "synthesis")))
      .catch(() => setCatalog([]));
  }, [settings.speechExe, finished, shown]);
  useEffect(() => {
    setCheck(null);
    if (prof?.speechExe)
      ipc
        .speechVersion(prof.speechExe)
        .then(setVersion)
        .catch((e) => setVersion(`エラー: ${e}`));
  }, [sel, prof?.speechExe]);

  const save = (p: ModelProfile) =>
    app().saveSettings({ ...settings, profiles: settings.profiles.map((x) => (x.id === p.id ? p : x)) });
  const pickFile = async (ext: string[], title: string) => {
    const f = await open({ multiple: false, title, filters: [{ name: ext.join("/"), extensions: ext }] });
    return f ? String(f) : null;
  };

  const addProfile = async (adapterId: string) => {
    const a = adapters.find((x) => x.id === adapterId)!;
    const p = await ipc.newProfile(
      adapterId,
      uid().slice(0, 8),
      `${a.displayName} 新規`,
      adapterId === "irodori" ? "irodori-tts-mf" : adapterId === "irodori5" ? "irodori-tts-v5" : "",
      settings.speechExe,
    );
    await app().saveSettings({ ...settings, profiles: [...settings.profiles, p] });
    setSel(p.id);
  };

  const running = engine.state !== "stopped" && "profileId" in engine && engine.profileId === sel;
  const missing = prof ? fetchedState(catalog, prof.model) === "missing" : false;
  const free = devices.find((d) => d.name === prof?.device)?.memory_free;
  const need = check && typeof check !== "string" ? Number(check.info.file_bytes ?? 0) : 0;
  // The same estimate as the check before an engine start (memguard::estimate, D-58).
  const est = need * 1.1 + 512 * 2 ** 20;

  return (
    <Page title="モデル管理">
      <div className="models">
        <div className="profile-list">
          {settings.profiles.map((p) => (
            <button key={p.id} className={p.id === sel ? "on" : ""} onClick={() => setSel(p.id)}>
              {p.name}
              {engine.state !== "stopped" && "profileId" in engine && engine.profileId === p.id && (
                <span className={`dot ${engine.state}`} />
              )}
            </button>
          ))}
          <button className="small primary" onClick={() => app().openDialog("catalog")}>
            ⤓ カタログから入手
          </button>
          <div className="muted small-text">手動で追加:</div>
          {adapters.map((a) => (
            <button key={a.id} className="small" onClick={() => addProfile(a.id)}>
              ＋ {a.displayName}
            </button>
          ))}
        </div>
        {prof && adapter && (
          // Keyed by profile: the env and extra-args fields are uncontrolled (saved on blur), so without a
          // remount they would keep the previous profile's text, and leaving them would save it here.
          <div className="profile-form" key={prof.id}>
            <label className="block">
              名前
              <input value={prof.name} onChange={(e) => save({ ...prof, name: e.target.value })} />
            </label>
            <label className="block">
              アダプタ
              <select value={prof.adapter} onChange={(e) => save({ ...prof, adapter: e.target.value })}>
                {adapters.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.displayName}
                  </option>
                ))}
              </select>
            </label>
            <label className="block">
              speech.exe
              <span className="with-button">
                <input value={prof.speechExe} onChange={(e) => save({ ...prof, speechExe: e.target.value })} />
                <button
                  onClick={async () => {
                    const f = await pickFile(["exe"], "speech.exe");
                    if (f) await save({ ...prof, speechExe: f });
                  }}
                >
                  …
                </button>
              </span>
              <span className="muted small-text">
                {version || "（未確認）"} — 公式 Windows 版は Vulkan ビルドです。
              </span>
              <InstallButton />
            </label>
            <label className="block">
              モデル（GGUF のパス、または speech.cpp のモデル名）
              <span className="with-button">
                <input
                  value={prof.model}
                  placeholder="E:\models\Drama-35B-A3B-Japanese-v3-Q4_K.gguf"
                  onChange={(e) => save({ ...prof, model: e.target.value })}
                />
                <button
                  onClick={async () => {
                    const f = await pickFile(["gguf"], "モデル");
                    if (f) await save({ ...prof, model: f });
                  }}
                >
                  …
                </button>
              </span>
            </label>
            {prof.adapter.startsWith("irodori") && (
              <div className="catalog">
                {fetchedIrodori(catalog, prof.adapter).map((m) => (
                  <button
                    key={m.value}
                    className={prof.model === m.value ? "on small" : "small"}
                    onClick={() => save({ ...prof, model: m.value })}
                    title={m.path}
                  >
                    {m.label}
                  </button>
                ))}
                <button className="small" onClick={() => app().openDialog("catalog")}>
                  ⤓ ほかの Irodori モデルを入手…
                </button>
              </div>
            )}
            {missing && (
              <div className="warn-text">
                ⚠ 「{prof.model}」はまだダウンロードされていません。
                <button className="small primary" onClick={() => app().openDialog("catalog")}>
                  カタログから入手…
                </button>
              </div>
            )}
            <div className="grid2">
              <label>
                デバイス
                <select value={prof.device} onChange={(e) => save({ ...prof, device: e.target.value })}>
                  <option value="auto">auto</option>
                  {devices.map((d) => (
                    <option key={d.name} value={d.name}>
                      {d.name} — {d.description.trim()} ({gib(d.memory_free)} 空き / {gib(d.memory_total)})
                    </option>
                  ))}
                  {!devices.some((d) => d.name === prof.device) && prof.device !== "auto" && (
                    <option value={prof.device}>{prof.device}</option>
                  )}
                </select>
              </label>
              <label>
                スレッド
                <input
                  type="number"
                  min={0}
                  value={prof.threads ?? ""}
                  placeholder="自動"
                  onChange={(e) => save({ ...prof, threads: e.target.value ? Number(e.target.value) : null })}
                />
              </label>
            </div>
            <label className="block">
              環境変数（1行に KEY=VALUE）
              <textarea
                rows={3}
                defaultValue={Object.entries(prof.env)
                  .map(([k, v]) => `${k}=${v}`)
                  .join("\n")}
                onBlur={(e) => {
                  const env: Record<string, string> = {};
                  for (const l of e.target.value.split("\n")) {
                    const i = l.indexOf("=");
                    if (i > 0) env[l.slice(0, i).trim()] = l.slice(i + 1).trim();
                  }
                  void save({ ...prof, env });
                }}
              />
              {prof.adapter === "drama3" && (
                <span className="muted small-text">
                  Drama-3 Q4_K/Q5_K は Vulkan で GGML_VK_DISABLE_F16 / COOPMAT / COOPMAT2 = 1 が必要です（CUDA 不可）。
                </span>
              )}
            </label>
            <label className="block">
              追加の引数（スペース区切り）
              <input
                defaultValue={prof.extraArgs.join(" ")}
                onBlur={(e) => save({ ...prof, extraArgs: e.target.value.split(/\s+/).filter(Boolean) })}
              />
            </label>
            <p className="license">⚖ {adapter.capabilities.licenseNote}</p>
            <div className="row-buttons">
              <button
                onClick={async () => {
                  setCheck("確認中…");
                  try {
                    setCheck(await ipc.modelInfo(prof.id));
                  } catch (e) {
                    setCheck(`エラー: ${e}`);
                  }
                }}
              >
                モデルを確認
              </button>
              {running ? (
                <button onClick={() => app().stopEngine()}>停止</button>
              ) : (
                <button
                  className="primary"
                  disabled={!!starting || missing}
                  title={missing ? "先にモデルをダウンロードしてください" : undefined}
                  onClick={() => app().startEngine(prof.id)}
                >
                  {starting === prof.id ? "準備中…" : "このモデルで起動（切替）"}
                </button>
              )}
              <button
                className="danger"
                disabled={settings.profiles.length <= 1}
                onClick={async () => {
                  if (!(await askConfirm(`プロファイル「${prof.name}」を削除しますか？（モデルファイルは消えません）`)))
                    return;
                  const rest = settings.profiles.filter((p) => p.id !== prof.id);
                  void app().saveSettings({ ...settings, profiles: rest, activeProfileId: rest[0]?.id ?? null });
                  setSel(rest[0]?.id ?? "");
                }}
              >
                削除
              </button>
            </div>
            {typeof check === "string" && <p className="muted">{check}</p>}
            {check && typeof check !== "string" && (
              <div className="check">
                <div>
                  <b>{String(check.info.name ?? "")}</b> {String(check.info.weight_type ?? "")} —{" "}
                  {String(check.info.architecture ?? "")}, {String(check.info.sample_rate ?? "")} Hz
                </div>
                <div className="muted small-text">{check.path}</div>
                {prof.model.toLowerCase().endsWith(".gguf") && (
                  <div className={check.sidecar ? "ok-text" : "warn-text"}>
                    {check.sidecar
                      ? "✓ .gguf.json サイドカーあり"
                      : "⚠ .gguf.json サイドカーが見つかりません（モデルの横に置いてください）"}
                  </div>
                )}
                {need > 0 && free !== undefined && (
                  <div className={free > est ? "ok-text" : "warn-text"}>
                    必要VRAM 目安 {gib(est)}（ファイル {gib(need)} + 作業領域） / 空き {gib(free)}
                    {free <= est && " — 一部のエキスパートが CPU で計算され遅くなります"}
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </div>
    </Page>
  );
}

export function InstallButton() {
  const installing = useApp((s) => s.installing);
  return (
    <button
      className="small"
      disabled={installing}
      onClick={() => useApp.getState().installSpeech()}
      title="GitHub の公式リリースから zip を取得し、SHA256SUMS で検証して展開します"
    >
      {installing ? "ダウンロード中…" : "⤓ speech.cpp をダウンロード（公式・SHA検証）"}
    </button>
  );
}
