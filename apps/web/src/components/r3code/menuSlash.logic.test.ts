import { ProviderDriverKind } from "@t3tools/contracts/providerInstance";
import { mSource } from "gt-react";
import { describe, expect, it } from "vite-plus/test";

import type { ComposerCommandItem } from "../chat/ComposerCommandMenu";
import {
  arrangeSlashMenu,
  HEAD_COMMAND_NAMES,
  INITIAL_SKILL_USAGE,
  recordSkillUsage,
  type SlashMenuGroup,
} from "./menuSlash.logic";

const provider = ProviderDriverKind.make("claudeAgent");
const NOW = Date.UTC(2026, 11, 25);
const DAY = 24 * 3600 * 1000;

const skill = (name: string): ComposerCommandItem => ({
  id: `skill:${provider}:${name}`,
  type: "skill",
  provider,
  skill: { name, path: `/skills/${name}/SKILL.md`, enabled: true, scope: "user" },
  label: `/skill:${name}`,
  description: "",
});
const command = (name: string): ComposerCommandItem => ({
  id: `provider-slash-command:${provider}:${name}`,
  type: "provider-slash-command",
  provider,
  command: { name },
  label: `/${name}`,
  description: "",
});
const labels = (groups: ReadonlyArray<SlashMenuGroup>) =>
  groups.flatMap(({ items }) => items.map((item) => item.label));

const SKILLS = ["anthropic-skills:docx", "alpha", "beta", "delta", "epsilon", "gamma"];
const ITEMS = [command("goal"), command("compact"), ...SKILLS.map(skill)];

describe("arrangeSlashMenu", () => {
  it("starts with empty skill usage", () => {
    expect(INITIAL_SKILL_USAGE).toEqual({});
  });

  it("shows the four top skills, then the pinned commands", () => {
    expect(labels(arrangeSlashMenu(mSource, ITEMS, INITIAL_SKILL_USAGE, null, NOW))).toEqual([
      "/skill:alpha",
      "/skill:beta",
      "/skill:delta",
      "/skill:epsilon",
      "All skills",
      "/compact",
      "All commands",
    ]);
  });

  it("ranks skills by frequency x recency with a weekly half-life and a 10% floor", () => {
    let usage = INITIAL_SKILL_USAGE;
    usage = recordSkillUsage(usage, "gamma", NOW);
    usage = recordSkillUsage(usage, "gamma", NOW);
    usage = recordSkillUsage(usage, "beta", NOW - 30 * DAY);
    usage = recordSkillUsage(usage, "beta", NOW - 30 * DAY);
    usage = recordSkillUsage(usage, "alpha", NOW - 60 * DAY);
    const top = labels(arrangeSlashMenu(mSource, ITEMS, usage, null, NOW)).slice(0, 4);
    expect(top).toEqual(["/skill:gamma", "/skill:beta", "/skill:alpha", "/skill:delta"]);
  });

  it("records a new use without losing previous ones", () => {
    const first = recordSkillUsage(INITIAL_SKILL_USAGE, "ship", NOW);
    const second = recordSkillUsage(first, "ship", NOW + DAY);
    expect(second).toEqual({ ship: { uses: 2, lastUsed: NOW + DAY } });
    expect(second.ship?.uses).toBe(2);
  });

  it("splits all skills with the non-plugin ones first, then alphabetically", () => {
    const groups = arrangeSlashMenu(mSource, ITEMS, INITIAL_SKILL_USAGE, "skills", NOW);
    expect(groups.map((group) => group.title)).toEqual([null]);
    const all = labels(groups);
    expect(all[0]).toBe("All skills");
    expect(all).toHaveLength(7);
    expect(all.slice(-2)).toEqual(["/skill:gamma", "/skill:anthropic-skills:docx"]);
  });

  it("splits all commands without the skills", () => {
    expect(labels(arrangeSlashMenu(mSource, ITEMS, INITIAL_SKILL_USAGE, "commands", NOW))).toEqual([
      "All commands",
      "/goal",
      "/compact",
    ]);
  });

  it("pins model, clear, compact and usage-limits above All commands in that order", () => {
    expect([...HEAD_COMMAND_NAMES]).toEqual(["model", "clear", "compact", "usage-limits"]);
    const items = ["model", "clear", "compact", "usage-limits", "wrapped", "secret"].map(command);
    expect(labels(arrangeSlashMenu(mSource, items, INITIAL_SKILL_USAGE, null, NOW))).toEqual([
      "/model",
      "/clear",
      "/compact",
      "/usage-limits",
      "All commands",
    ]);
    const onlyPinned = ["model", "clear", "compact", "usage-limits"].map(command);
    expect(labels(arrangeSlashMenu(mSource, onlyPinned, INITIAL_SKILL_USAGE, null, NOW))).toEqual([
      "/model",
      "/clear",
      "/compact",
      "/usage-limits",
    ]);
  });

  it("recognises skills announced as commands before the skill folder is read", () => {
    const items = ["goal", "ship", "resume"].map(command);
    let usage = recordSkillUsage(INITIAL_SKILL_USAGE, "ship", NOW);
    usage = recordSkillUsage(usage, "ship", NOW);
    usage = recordSkillUsage(usage, "resume", NOW);
    expect(labels(arrangeSlashMenu(mSource, items, usage, null, NOW))).toEqual([
      "/ship",
      "/resume",
      "All commands",
    ]);
  });

  it("keeps the four plus four split while typing", () => {
    const items = [
      ...["jet", "jobs", "join", "json", "jump"].map(command),
      ...["ja", "jb", "jc", "jresume", "jship"].map(skill),
    ];
    const groups = arrangeSlashMenu(mSource, items, INITIAL_SKILL_USAGE, null, NOW, "j");
    expect(groups.map(({ title }) => title)).toEqual(["Skills", "Commands"]);
    expect(labels(groups)).toEqual([
      "/skill:ja",
      "/skill:jb",
      "/skill:jc",
      "/skill:jresume",
      "All matching skills",
      "/jet",
      "/jobs",
      "/join",
      "/json",
      "All matching commands",
    ]);
  });

  it("drops description-only matches only when a name matches", () => {
    const items = [command("model"), command("btw"), skill("ship")];
    expect(labels(arrangeSlashMenu(mSource, items, INITIAL_SKILL_USAGE, null, NOW, "mo"))).toEqual([
      "/model",
    ]);
    expect(
      labels(arrangeSlashMenu(mSource, items, INITIAL_SKILL_USAGE, null, NOW, "annexe")),
    ).toEqual(["/skill:ship", "/model", "/btw"]);
  });

  it("puts the exact name first, within and between groups", () => {
    const items = [command("doctor"), skill("doctor-who"), skill("anthropic-skills:docx")];
    const doctor = arrangeSlashMenu(mSource, items, INITIAL_SKILL_USAGE, null, NOW, "doctor");
    expect(labels(doctor)[0]).toBe("/doctor");
    const docx = arrangeSlashMenu(mSource, items, INITIAL_SKILL_USAGE, null, NOW, "docx");
    expect(labels(docx)[0]).toBe("/skill:anthropic-skills:docx");
  });

  it("keeps only the first duplicate command", () => {
    const items = [command("model"), command("model"), command("goal")];
    expect(labels(arrangeSlashMenu(mSource, items, INITIAL_SKILL_USAGE, null, NOW))).toEqual([
      "/model",
      "All commands",
    ]);
  });

  it("adds no section entry when nothing is hidden", () => {
    expect(
      labels(arrangeSlashMenu(mSource, [skill("ship")], INITIAL_SKILL_USAGE, null, NOW)),
    ).toEqual(["/skill:ship"]);
  });
});
