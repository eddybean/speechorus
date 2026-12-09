import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import palette from "../../../assets/tags/irodori5.json";
import suggest from "../../../assets/tags/irodori5-suggest.json";
import { SCOPED_TAGS } from "../../lib/text";
import { TagPalette, recentFor } from "./TagPalette";
import { useApp } from "../../store/app";
import { emptyProject, newLine, useProject } from "../../store/project";
import type { AdapterDescriptor, AppSettings } from "../../lib/types";

describe("Irodori v5 palette", () => {
  it("holds English tags and the seven scoped tags", () => {
    const free = palette.categories.filter((c) => !("scoped" in c)).flatMap((c) => c.tags.map((t) => t.tag));
    expect(free.every((t) => /^[a-z ,'-]+$/.test(t))).toBe(true);
    const scoped = palette.categories.find((c) => "scoped" in c)!.tags.map((t) => t.tag);
    expect([...scoped].sort()).toEqual([...SCOPED_TAGS].sort());
    expect(palette.categories.find((c) => c.id === "nsfw")).toHaveProperty("nsfw", true);
  });
  it("keeps sexual descriptions out of the plain suggestions", () => {
    expect(suggest.tags.length).toBeGreaterThan(3000);
    expect(suggest.tags.some((t) => /moan/.test(t))).toBe(false);
    expect(suggest.nsfw.some((t) => /moan/.test(t))).toBe(true);
  });
  it("shows each palette its own recent tags", () => {
    const recent = ["[soft sigh]", "[寂しそうに]", "🤭", "<whisper>"];
    expect(recentFor(recent, { syntax: "brackets", ascii: true })).toEqual(["[soft sigh]", "<whisper>"]);
    expect(recentFor(recent, { syntax: "brackets" })).toEqual(["[soft sigh]", "[寂しそうに]"]);
    expect(recentFor(recent, { syntax: "emoji" })).toEqual(["🤭"]);
  });
});

describe("TagPalette with Irodori v5", () => {
  const adapter = {
    id: "irodori5",
    displayName: "Irodori-TTS v5",
    voiceFamily: "irodori",
    capabilities: { tagSyntax: "brackets", tagPalette: "irodori5", designPrompt: "voice_caption" },
    options: [],
  } as unknown as AdapterDescriptor;

  function setup(text: string) {
    const p = emptyProject();
    const l = newLine({ text });
    p.lines = [l];
    useProject.setState({ project: p, activeLineId: l.id });
    useApp.setState({
      adapters: [adapter],
      settings: {
        profiles: [{ id: "p", adapter: "irodori5" }],
        activeProfileId: "p",
        showNsfwTags: false,
        recentTags: [],
      } as unknown as AppSettings,
      saveSettings: vi.fn(async () => {}),
    });
    render(<TagPalette />);
    return l.id;
  }
  const text = (id: string) => useProject.getState().project.lines.find((l) => l.id === id)!.text;

  it("inserts English tags with their Japanese label, and wraps the line in a scoped tag", () => {
    const id = setup("こんにちは。");
    fireEvent.click(screen.getByRole("button", { name: /^soft breathy giggle/ }));
    expect(text(id)).toBe("こんにちは。[soft breathy giggle]");
    fireEvent.click(screen.getByRole("button", { name: /^<whisper>/ }));
    expect(text(id)).toBe("<whisper>こんにちは。[soft breathy giggle]</whisper>");
    expect(screen.queryByRole("button", { name: /^breathy moan/ })).toBeNull();
  });

  it("suggests frequent tags for the description being typed", async () => {
    setup("");
    const input = screen.getByPlaceholderText(/英語で自由入力/);
    fireEvent.change(input, { target: { value: "calm, gent" } });
    // The list loads on first use.
    const values = () =>
      [...document.querySelectorAll("#tag-suggestions option")].map((o) => (o as HTMLOptionElement).value);
    await waitFor(() => expect(values()).toContain("calm, gentle"), { timeout: 5000 });
    const options = values();
    expect(options.every((o) => o.startsWith("calm, gent"))).toBe(true);
  });
});
