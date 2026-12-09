// App-wide state: settings, model adapters, engine, queue, voice library, notices.
import { create } from "zustand";
import { askConfirm } from "../lib/dialog";
import { inTauri, ipc, joinPath, onAppEvent } from "../lib/ipc";
import type {
  Take,
  DownloadProgress,
  AdapterDescriptor,
  AppSettings,
  EngineState,
  JobSpec,
  MemoryCheck,
  ModelProfile,
  Voice,
} from "../lib/types";
import type { BatchSettings } from "../features/generate/jobs";
import { useProject } from "./project";
import { MAX_VOLUME, setOutputVolume } from "../lib/player";

export interface JobInfo {
  lineId: string | null;
  sceneId: string | null;
  status: "queued" | "running";
  seconds: number;
}

export interface Notice {
  id: number;
  kind: "info" | "warn" | "error";
  text: string;
}

/** The screens of the main pane. */
export type View = "script" | "voices" | "models";

interface AppStore {
  ready: boolean;
  settings: AppSettings | null;
  adapters: AdapterDescriptor[];
  engine: EngineState;
  logs: string[];
  jobs: Record<string, JobInfo>;
  jobOrder: string[];
  /** When the running job started, and how long finished jobs took (ms), for the ETA. */
  runningSince: number | null;
  jobDurations: number[];
  installing: boolean;
  /**
   * The profile whose start is being prepared (model path lookup, memory check, the confirmation) before the
   * engine reports `loading`; a second start meanwhile is ignored (D-59).
   */
  engineStarting: string | null;
  downloads: Record<string, DownloadProgress>;
  /** Voice design (prompt → candidates → fixed voice): the jobs in flight and the candidates made. */
  design: { jobs: Record<string, string>; candidates: DesignCandidate[] };
  installSpeech: () => Promise<void>;
  voices: Voice[];
  batch: BatchSettings;
  notices: Notice[];
  /** A modal dialog over the window. */
  dialog: null | "export" | "settings" | "catalog";
  /** The screen in the main pane, chosen from the left rail (D-54). */
  view: View;
  setView: (v: View) => void;
  /** Whether the cast panel beside the script is shown. */
  castOpen: boolean;
  /** Shows or hides the cast panel; from another screen it goes back to the script with the panel shown. */
  toggleCast: () => void;

  init: () => Promise<void>;
  saveSettings: (s: AppSettings) => Promise<void>;
  /** Changes the playback volume or mute at once; writing settings.json waits until the slider rests. */
  setPlayback: (p: { volume?: number; muted?: boolean }) => void;
  activeProfile: () => ModelProfile | undefined;
  activeAdapter: () => AdapterDescriptor | undefined;
  refreshVoices: () => Promise<void>;
  startEngine: (profileId: string) => Promise<void>;
  stopEngine: () => Promise<void>;
  enqueue: (jobs: JobSpec[]) => Promise<void>;
  cancelAll: () => Promise<void>;
  cancelLine: (lineId: string) => Promise<void>;
  setBatch: (b: Partial<BatchSettings>) => void;
  notify: (kind: Notice["kind"], text: string) => void;
  dismiss: (id: number) => void;
  openDialog: (d: AppStore["dialog"]) => void;
}

let noticeSeq = 1;
let unlisten: (() => void) | null = null;
// StrictMode runs the mount effect twice: both calls must share one start, or each registers a listener
// and every event (a finished take among them) is handled twice.
let starting: Promise<void> | null = null;
let playbackSave: ReturnType<typeof setTimeout> | null = null;
export const PLAYBACK_SAVE_MS = 400;

export const useApp = create<AppStore>()((set, get) => ({
  ready: false,
  settings: null,
  adapters: [],
  engine: { state: "stopped" },
  logs: [],
  jobs: {},
  jobOrder: [],
  runningSince: null,
  jobDurations: [],
  installing: false,
  engineStarting: null,
  downloads: {},
  design: { jobs: {}, candidates: [] },
  installSpeech: async () => {
    if (
      !(await askConfirm(
        "speech.cpp の最新公式リリース（Windows Vulkan 版・約30MB）を GitHub からダウンロードし、SHA-256 を確認して展開します。よろしいですか？",
      ))
    )
      return;
    set({ installing: true });
    try {
      const s = await ipc.installSpeech();
      set({ settings: s });
      get().notify("info", `speech.cpp をインストールしました: ${s.speechExe}`);
    } catch (e) {
      get().notify("error", `インストールに失敗: ${e}`);
    } finally {
      set({ installing: false });
    }
  },
  voices: [],
  batch: { takesPerLine: 1, seedMode: "random", baseSeed: 1 },
  notices: [],
  dialog: null,
  view: "script",
  setView: (view) => set({ view }),
  castOpen: true,
  toggleCast: () => set((s) => (s.view === "script" ? { castOpen: !s.castOpen } : { view: "script", castOpen: true })),

  init: () =>
    (starting ??= (async () => {
      if (!inTauri) {
        set({ ready: true });
        return;
      }
      const [settings, adapters, engine, voices, workDir] = await Promise.all([
        ipc.getSettings(),
        ipc.listAdapters(),
        ipc.engineState(),
        ipc.voicesList(),
        ipc.projectNew(),
      ]);
      const p = useProject.getState();
      p.load(p.project, null, workDir);
      document.documentElement.dataset.theme = settings.theme;
      set({ settings, adapters, engine, voices, ready: true });
      // Shown as errors so they stay up long enough to read the path of the file that was moved aside.
      for (const n of await ipc.takeStartupNotices().catch(() => [])) get().notify("error", n);
      unlisten?.();
      unlisten = await onAppEvent((ev) => {
        if (ev.kind === "engine") {
          set({ engine: ev.data });
          if (ev.data.state === "failed") get().notify("error", `エンジン: ${ev.data.message}`);
        } else if (ev.kind === "download") {
          const d = ev.data;
          // Terminal events carry no byte counts: keep the last ones so the bar stays meaningful.
          set((s) => {
            const prev = s.downloads[d.id];
            const keep = d.total === 0 && prev ? { done: prev.done, total: prev.total, file: prev.file } : {};
            return { downloads: { ...s.downloads, [d.id]: { ...d, ...keep } } };
          });
          if (d.phase === "done") {
            get().notify("info", `ダウンロード完了: ${d.message}`);
            void ipc.getSettings().then((s) => set({ settings: s }));
          } else if (d.phase === "failed") {
            get().notify("error", `ダウンロード失敗: ${d.message}`);
          }
        } else if (ev.kind === "engineLog") {
          set((s) => ({ logs: [...s.logs.slice(-199), ev.data.line] }));
        } else {
          const q = ev.data;
          set((s) => {
            const jobs = { ...s.jobs };
            let jobOrder = s.jobOrder;
            let { runningSince, jobDurations } = s;
            switch (q.type) {
              case "started":
                if (jobs[q.jobId]) jobs[q.jobId] = { ...jobs[q.jobId], status: "running" };
                runningSince = Date.now();
                break;
              case "progress":
                if (jobs[q.jobId]) jobs[q.jobId] = { ...jobs[q.jobId], seconds: q.seconds };
                break;
              case "done":
                if (runningSince) jobDurations = [...jobDurations.slice(-19), Date.now() - runningSince];
                runningSince = null;
                delete jobs[q.jobId];
                jobOrder = jobOrder.filter((j) => j !== q.jobId);
                break;
              case "failed":
              case "cancelled":
                if (s.jobs[q.jobId]?.status === "running") runningSince = null;
                delete jobs[q.jobId];
                jobOrder = jobOrder.filter((j) => j !== q.jobId);
                break;
            }
            return { jobs, jobOrder, runningSince, jobDurations };
          });
          if (q.type === "done") {
            const proj = useProject.getState();
            const designDir = get().design.jobs[q.jobId];
            if (designDir !== undefined) {
              set((s) => {
                const jobs = { ...s.design.jobs };
                delete jobs[q.jobId];
                return {
                  design: {
                    jobs,
                    candidates: [...s.design.candidates, { take: q.take, path: joinPath(designDir, q.take.file) }],
                  },
                };
              });
            } else if (q.sceneId) proj.addSceneTake(q.sceneId, q.take);
            else if (q.lineId) proj.addTake(q.lineId, q.take);
            for (const w of q.warnings) get().notify("warn", w);
            if (q.take.stopReason !== "complete")
              get().notify("warn", `最大長 (${q.take.stopReason}) で打ち切られました: ${q.take.text.slice(0, 20)}…`);
          } else if ((q.type === "failed" || q.type === "cancelled") && get().design.jobs[q.jobId] !== undefined) {
            set((s) => {
              const jobs = { ...s.design.jobs };
              delete jobs[q.jobId];
              return { design: { ...s.design, jobs } };
            });
            if (q.type === "failed") get().notify("error", `候補の生成に失敗: ${q.message}`);
          } else if (q.type === "failed") {
            get().notify("error", `生成に失敗: ${q.message}`);
          }
        }
      });
    })()),

  saveSettings: async (s) => {
    // Update the UI at once (inputs are controlled by it), then persist.
    set({ settings: s });
    document.documentElement.dataset.theme = s.theme;
    await ipc.saveSettings(s);
  },
  setPlayback: ({ volume, muted }) => {
    const s = get().settings;
    if (!s) return;
    const next = {
      ...s,
      ...(volume !== undefined && { playbackVolume: Math.min(MAX_VOLUME, Math.max(0, volume)) }),
      ...(muted !== undefined && { playbackMuted: muted }),
    };
    set({ settings: next });
    if (playbackSave) clearTimeout(playbackSave);
    playbackSave = setTimeout(() => {
      playbackSave = null;
      const latest = get().settings;
      if (latest && inTauri) void ipc.saveSettings(latest);
    }, PLAYBACK_SAVE_MS);
  },
  activeProfile: () => {
    const s = get().settings;
    const eng = get().engine;
    const id = eng.state !== "stopped" && eng.profileId ? eng.profileId : s?.activeProfileId;
    return s?.profiles.find((p) => p.id === id) ?? s?.profiles[0];
  },
  activeAdapter: () => {
    const p = get().activeProfile();
    return get().adapters.find((a) => a.id === p?.adapter);
  },
  refreshVoices: async () => set({ voices: await ipc.voicesList() }),
  startEngine: async (profileId) => {
    if (get().engineStarting) return;
    set({ engineStarting: profileId });
    try {
      const s = get().settings;
      if (s && s.activeProfileId !== profileId) await get().saveSettings({ ...s, activeProfileId: profileId });
      const r = await ipc.engineStart(profileId);
      if (r.status === "blocked") get().notify("error", memoryBlockedText(r.check));
      else if (r.status === "confirm" && (await askConfirm(memoryConfirmText(r.check))))
        await ipc.engineStart(profileId, true);
    } catch (e) {
      // A failure after the process started is reported by the engine's "failed" event.
      if (get().engine.state !== "failed") get().notify("error", String(e));
    } finally {
      set({ engineStarting: null });
    }
  },
  stopEngine: async () => {
    await ipc.engineStop();
  },
  enqueue: async (jobs) => {
    if (!jobs.length) return;
    set((s) => {
      const add: Record<string, JobInfo> = {};
      for (const j of jobs) add[j.jobId] = { lineId: j.lineId, sceneId: j.sceneId, status: "queued", seconds: 0 };
      return { jobs: { ...s.jobs, ...add }, jobOrder: [...s.jobOrder, ...jobs.map((j) => j.jobId)] };
    });
    await ipc.enqueue(jobs);
  },
  cancelAll: async () => {
    await ipc.cancelAll();
  },
  cancelLine: async (lineId) => {
    const ids = Object.entries(get().jobs)
      .filter(([, j]) => j.lineId === lineId)
      .map(([id]) => id);
    for (const id of ids) await ipc.cancelJob(id);
  },
  setBatch: (b) => set((s) => ({ batch: { ...s.batch, ...b } })),
  notify: (kind, text) => {
    const id = noticeSeq++;
    set((s) => ({ notices: [...s.notices.slice(-4), { id, kind, text }] }));
    setTimeout(() => get().dismiss(id), kind === "error" ? 12000 : 6000);
  },
  dismiss: (id) => set((s) => ({ notices: s.notices.filter((n) => n.id !== id) })),
  openDialog: (d) => set({ dialog: d }),
}));

const gib = (b: number) => (b / 2 ** 30).toFixed(1) + " GiB";
const memName = (c: MemoryCheck) => (c.gpu ? `${c.device}（${c.description || "GPU"}）の VRAM` : "メインメモリ");

/** The question asked when the model may not fit (D-58). */
export function memoryConfirmText(c: MemoryCheck): string {
  return [
    `${memName(c)}の空きが足りない可能性があります。`,
    `必要 ${gib(c.need)}${c.level === "low" ? "（モデルファイル）" : "（目安）"} / 空き ${gib(c.free)}`,
    "ほかのアプリがメモリを使っている状態で読み込むと、PC が固まったり極端に遅くなったりすることがあります。",
    "それでも起動しますか？（確認の強さは 設定 → システム保護 で変えられます）",
  ].join("\n");
}

/** The notice when the check refuses to start (D-58). */
export function memoryBlockedText(c: MemoryCheck): string {
  return (
    `起動を中止しました: ${memName(c)}の空き ${gib(c.free)} が、必要量 ${gib(c.need)}（余裕 1.5 GiB を含む）に足りません。` +
    "ほかのアプリを閉じるか、設定 → システム保護 を緩めてください。"
  );
}

/** The profile chosen in the engine panel (the first one if none is set); the engine may still run another. */
export function chosenProfile(settings: AppSettings | null | undefined): ModelProfile | undefined {
  return settings?.profiles.find((p) => p.id === settings.activeProfileId) ?? settings?.profiles[0];
}

// All playback follows the volume in the settings, whichever way they change (load, slider, a reload from Rust).
useApp.subscribe((s, prev) => {
  if (s.settings && s.settings !== prev.settings) setOutputVolume(s.settings.playbackVolume, s.settings.playbackMuted);
});

/** Seconds until the queue is empty: the mean of the recent jobs × the jobs left, minus the running one's time so far. */
export function queueEta(
  remaining: number,
  durations: number[],
  runningSince: number | null,
  now = Date.now(),
): number | null {
  if (remaining === 0 || durations.length === 0) return null;
  const mean = durations.reduce((a, b) => a + b, 0) / durations.length;
  const elapsed = runningSince !== null ? Math.min(now - runningSince, mean) : 0;
  return Math.max(0, (mean * remaining - elapsed) / 1000);
}

export interface DesignCandidate {
  take: Take;
  path: string;
  /** What ASR heard, to catch a candidate that stopped before the end of the sample. */
  asr?: string;
}
