// Searchable, categorized acting-tag palette for the active model.
import { useEffect, useMemo, useState } from "react";
import drama3 from "../../../assets/tags/drama3.json";
import irodori from "../../../assets/tags/irodori-emoji.json";
import irodori5 from "../../../assets/tags/irodori5.json";
import { normalizeTag, insertTag, wrapScoped } from "../../lib/text";
import type { TagPaletteData } from "../../lib/types";
import { useApp } from "../../store/app";
import { useProject } from "../../store/project";
import { insertAtCursor, wrapAtCursor } from "../script/LineEditor";

const PALETTES: Record<string, TagPaletteData> = {
  drama3: drama3 as TagPaletteData,
  "irodori-emoji": irodori as TagPaletteData,
  irodori5: irodori5 as TagPaletteData,
};

/** Frequent free-form tags to suggest while typing, for palettes that have a list (loaded on first use). */
const SUGGESTIONS: Record<string, () => Promise<{ tags: string[]; nsfw: string[] }>> = {
  irodori5: () => import("../../../assets/tags/irodori5-suggest.json").then((m) => m.default),
};

interface Item {
  value: string;
  label: string;
  help: string;
  scoped: boolean;
}

function items(p: TagPaletteData, catId: string, showNsfw: boolean): Item[] {
  return p.categories
    .filter((c) => (catId === "*" || c.id === catId) && (showNsfw || !c.nsfw))
    .flatMap((c) =>
      c.tags.map((t) =>
        typeof t === "string"
          ? { value: t, label: t, help: "", scoped: !!c.scoped }
          : { value: t.tag, label: t.label, help: t.help, scoped: !!c.scoped },
      ),
    );
}

/** Changes the active line's text, for when no line editor has focus. */
function editActiveLine(change: (text: string) => string) {
  const s = useProject.getState();
  const l = s.project.lines.find((x) => x.id === s.activeLineId);
  if (l) s.setLineText(l.id, change(l.text));
}

export function insertTagEverywhere(tag: string) {
  // No editor has focus: append to the active line.
  if (!insertAtCursor(tag)) editActiveLine((t) => insertTag(t, t.length, t.length, tag).text);
}

/** Encloses the selection, or the whole line, in a scoped tag (`<whisper>…</whisper>`). */
export function wrapScopedEverywhere(name: string) {
  if (!wrapAtCursor(name)) editActiveLine((t) => wrapScoped(t, 0, 0, name).text);
}

/** A scoped tag is remembered among the recent tags as its opening tag, `<whisper>`. */
const recentScoped = (name: string) => `<${name}>`;
const scopedOfRecent = (t: string) => /^<(\w+)>$/.exec(t)?.[1];

/** The recent tags that belong to a palette: emoji, `[..]` cues, or (for an English palette) ASCII cues and scoped tags. */
export function recentFor(recent: string[], p: Pick<TagPaletteData, "syntax" | "ascii">): string[] {
  const isTag = (t: string) => t.startsWith("[") || t.startsWith("<");
  if (p.syntax === "emoji") return recent.filter((t) => !isTag(t));
  if (p.ascii) return recent.filter((t) => isTag(t) && /^[\x20-\x7e]+$/.test(t));
  // Only English palettes have scoped tags, so another bracket palette shows its `[..]` cues alone.
  return recent.filter((t) => t.startsWith("["));
}

export function TagPalette() {
  const adapter = useApp((s) => s.activeAdapter());
  const settings = useApp((s) => s.settings);
  const [q, setQ] = useState("");
  const [cat, setCat] = useState("*");
  const [free, setFree] = useState("");
  const paletteId = adapter?.capabilities.tagPalette ?? "drama3";
  const palette = PALETTES[paletteId] ?? PALETTES.drama3;
  const syntax = palette.syntax;
  const showNsfw = !!settings?.showNsfwTags;
  const list = useMemo(() => {
    const all = items(palette, cat, showNsfw);
    const qq = q.trim();
    return qq ? all.filter((i) => i.value.includes(qq) || i.label.includes(qq) || i.help.includes(qq)) : all;
  }, [palette, cat, showNsfw, q]);

  const [suggest, setSuggest] = useState<{ tags: string[]; nsfw: string[] } | null>(null);
  useEffect(() => {
    setSuggest(null);
    let alive = true;
    SUGGESTIONS[paletteId]?.()
      .then((x) => alive && setSuggest(x))
      .catch(() => {}); // Typing still works without suggestions.
    return () => {
      alive = false;
    };
  }, [paletteId]);
  const suggestions = useMemo(() => {
    if (!suggest) return [];
    // One description is typed at a time: suggest for the part after the last comma.
    const typed = free.replace(/^\[/, "");
    const cut = typed.lastIndexOf(",") + 1; // 0 without a comma
    const word = typed.slice(cut).trim().toLowerCase();
    if (!word) return [];
    const head = cut ? typed.slice(0, cut) + " " : "";
    const pool = showNsfw ? [...suggest.tags, ...suggest.nsfw] : suggest.tags;
    return pool
      .filter((t) => t.startsWith(word))
      .slice(0, 30)
      .map((t) => head + t);
  }, [suggest, free, showNsfw]);

  const remember = (tag: string) => {
    const s = useApp.getState().settings;
    if (s) {
      const recent = [tag, ...s.recentTags.filter((t) => t !== tag)].slice(0, 12);
      void useApp.getState().saveSettings({ ...s, recentTags: recent });
    }
  };
  const insert = (raw: string) => {
    const tag = normalizeTag(raw, syntax);
    if (!tag) return;
    insertTagEverywhere(tag);
    remember(tag);
  };
  const wrap = (name: string) => {
    wrapScopedEverywhere(name);
    remember(recentScoped(name));
  };
  /** A recent entry: a scoped tag wraps, anything else is inserted. */
  const pickRecent = (t: string) => {
    const name = scopedOfRecent(t);
    if (name) wrap(name);
    else insert(t);
  };

  const recent = recentFor(settings?.recentTags ?? [], palette);
  return (
    <div className="palette">
      <div className="palette-head">
        <input placeholder="タグを検索" value={q} onChange={(e) => setQ(e.target.value)} />
        <select value={cat} onChange={(e) => setCat(e.target.value)}>
          <option value="*">すべて</option>
          {palette.categories
            .filter((c) => showNsfw || !c.nsfw)
            .map((c) => (
              <option key={c.id} value={c.id}>
                {c.label}
              </option>
            ))}
        </select>
      </div>
      {recent.length > 0 && (
        <div className="tags recent">
          <span className="muted">最近:</span>
          {recent.map((t) => (
            <button key={t} className="tag" onMouseDown={(e) => e.preventDefault()} onClick={() => pickRecent(t)}>
              {t}
            </button>
          ))}
        </div>
      )}
      <div className="tags">
        {list.map((i) => (
          <button
            key={`${i.scoped ? "<" : ""}${i.value}`}
            className={`tag${syntax === "emoji" ? " emoji" : ""}`}
            title={[i.label, i.help].filter((x) => x && x !== i.value).join(": ")}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => (i.scoped ? wrap(i.value) : insert(i.value))}
          >
            {syntax === "emoji" ? `${i.value} ${i.label}` : i.scoped ? `<${i.value}>` : i.value}
            {syntax !== "emoji" && i.label !== i.value && <span className="tag-label">{i.label}</span>}
          </button>
        ))}
        {list.length === 0 && <span className="muted">該当なし</span>}
      </div>
      <form
        className="palette-free"
        onSubmit={(e) => {
          e.preventDefault();
          insert(free);
          setFree("");
        }}
      >
        <input
          placeholder={
            syntax === "emoji"
              ? "絵文字を入力"
              : palette.ascii
                ? "英語で自由入力（例: soft sigh）"
                : "自由入力（例: 寂しそうに）"
          }
          list={suggestions.length ? "tag-suggestions" : undefined}
          value={free}
          onChange={(e) => setFree(e.target.value)}
          onMouseDown={(e) => e.stopPropagation()}
        />
        {suggestions.length > 0 && (
          <datalist id="tag-suggestions">
            {suggestions.map((t) => (
              <option key={t} value={t} />
            ))}
          </datalist>
        )}
        <button type="submit" onMouseDown={(e) => e.preventDefault()}>
          挿入
        </button>
      </form>
    </div>
  );
}
