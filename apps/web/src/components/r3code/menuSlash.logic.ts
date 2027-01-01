import * as Schema from "effect/Schema";
import { msg } from "gt-react";

import type { MessageResolver } from "~/i18n/messages";
import type { ComposerCommandItem } from "../chat/ComposerCommandMenu";

/** Number of times and last-used time per skill name. */
export const SkillUsage = Schema.Record(
  Schema.String,
  Schema.Struct({ uses: Schema.Number, lastUsed: Schema.Number }),
);
export type SkillUsage = typeof SkillUsage.Type;

export const SKILL_USAGE_STORAGE_KEY = "r3code:skill-usage";

/**
 * R3Code starts empty: until the user picks skills, `arrangeSlashMenu` falls back to
 * non-plugin first, then alphabetical order.
 */
export const INITIAL_SKILL_USAGE: SkillUsage = {};

export type SlashMenuSection = "skills" | "commands";

export const BACK_ITEM_ID = "menu:back";
const HEAD_COUNT = 4;

/**
 * Commands pinned at the top while no query is typed. Mirrors j3's model / clear / compact /
 * usage set, mapped to R3Code's provider command `usage-limits`. `/wrapped`, `/secret`, `/side`,
 * `/btw` and `/fork` remain reachable in the full command list.
 */
export const HEAD_COMMAND_NAMES: ReadonlySet<string> = new Set([
  "model",
  "clear",
  "compact",
  "usage-limits",
]);

const WEEK_MS = 7 * 24 * 3600 * 1000;

export function recordSkillUsage(usage: SkillUsage, name: string, now: number): SkillUsage {
  return {
    ...usage,
    [name]: { uses: (usage[name]?.uses ?? 0) + 1, lastUsed: now },
  };
}

/** Frequency x recency: one week halves a use's weight, floored at 10% so old favourites still rank. */
function score(usage: SkillUsage, name: string, now: number): number {
  const entry = usage[name];
  if (!entry) return 0;
  return entry.uses * Math.max(0.5 ** ((now - entry.lastUsed) / WEEK_MS), 0.1);
}

function itemName(item: ComposerCommandItem): string {
  if (item.type === "skill") return item.skill.name;
  if (item.type === "provider-slash-command") return item.command.name;
  return item.type === "slash-command" ? item.command : "";
}

/** Section rows live only in the `/` menu, so they are kept out of `ComposerCommandItem`. */
export type SlashMenuSectionItem = {
  readonly id: string;
  readonly type: "menu-section";
  /** `null` returns to the top-level menu. */
  readonly section: SlashMenuSection | null;
  readonly label: string;
  readonly description: string;
};

export type SlashMenuItem = ComposerCommandItem | SlashMenuSectionItem;

function entry(section: SlashMenuSection | null, id: string, label: string): SlashMenuItem {
  return { id, type: "menu-section", section, label, description: "" };
}

export interface SlashMenuGroup {
  readonly title: string | null;
  readonly items: ReadonlyArray<SlashMenuItem>;
}

/** 0: exact name, 1: starts with the query, 2: contains it, 3: found another way. */
function rank(item: ComposerCommandItem, query: string): number {
  const name = itemName(item).toLowerCase();
  const short = name.slice(name.lastIndexOf(":") + 1);
  if (name === query || short === query) return 0;
  if (name.startsWith(query) || short.startsWith(query)) return 1;
  return name.includes(query) ? 2 : 3;
}

/**
 * The `/` menu: up to four skills ranked by frequency x recency, then up to four commands,
 * with the rest behind a section entry. `found` arrives sorted by relevance. Ported from
 * j3's `rangerMenuSlash`; behaviour is unchanged apart from the R3Code head-command set and
 * the empty initial usage.
 */
export function arrangeSlashMenu(
  m: MessageResolver,
  found: ReadonlyArray<ComposerCommandItem>,
  usage: SkillUsage,
  section: SlashMenuSection | null,
  now: number,
  query = "",
): SlashMenuGroup[] {
  // A row found only by its description would look out of place in the name-only `/` menu.
  const byName = found.filter((item) => rank(item, query) < 3);
  const items = byName.length > 0 ? byName : found;
  // Until the provider's skill folder is read, some providers announce skills as plain commands.
  const withoutSkills = !items.some((item) => item.type === "skill");
  const isSkill = (item: ComposerCommandItem) =>
    item.type === "skill" ||
    (withoutSkills &&
      item.type === "provider-slash-command" &&
      usage[item.command.name] !== undefined);
  // A plug-in skill carries its plug-in's name: "anthropic-skills:docx".
  const fromElsewhere = (item: ComposerCommandItem) => Number(itemName(item).includes(":"));
  const byNameOrder = (a: ComposerCommandItem, b: ComposerCommandItem) =>
    rank(a, query) - rank(b, query);

  const skills = items.filter(isSkill).toSorted((a, b) => {
    if (query && (byNameOrder(a, b) !== 0 || rank(a, query) >= 2)) return byNameOrder(a, b);
    return (
      score(usage, itemName(b), now) - score(usage, itemName(a), now) ||
      fromElsewhere(a) - fromElsewhere(b) ||
      itemName(a).localeCompare(itemName(b))
    );
  });
  // `/model` may exist both in R3Code and from the provider: keep the first one only.
  const names = new Set<string>();
  const commands = items
    .filter((item) => {
      if (isSkill(item) || names.has(itemName(item))) return false;
      names.add(itemName(item));
      return true;
    })
    .toSorted(query ? byNameOrder : () => 0);

  const skillsTitle = m(query ? msg("All matching skills") : msg("All skills"));
  const commandsTitle = m(query ? msg("All matching commands") : msg("All commands"));
  if (section === "skills" && skills.length > 0) {
    return [{ title: null, items: [entry(null, BACK_ITEM_ID, skillsTitle), ...skills] }];
  }
  if (section === "commands" && commands.length > 0) {
    return [{ title: null, items: [entry(null, BACK_ITEM_ID, commandsTitle), ...commands] }];
  }

  const headCommands = query
    ? commands.slice(0, HEAD_COUNT)
    : commands.filter((item) => HEAD_COMMAND_NAMES.has(itemName(item)));
  const groups: SlashMenuGroup[] = [
    {
      title: m(msg("Skills")),
      items: [
        ...skills.slice(0, HEAD_COUNT),
        ...(skills.length > HEAD_COUNT ? [entry("skills", "menu:skills", skillsTitle)] : []),
      ],
    },
    {
      title: m(msg("Commands")),
      items: [
        ...headCommands,
        ...(commands.length > headCommands.length
          ? [entry("commands", "menu:commands", commandsTitle)]
          : []),
      ],
    },
  ];
  // Enter validates the first row: a better-named command must therefore come first.
  const [skill, command] = [skills[0], commands[0]];
  if (query && skill && command && byNameOrder(command, skill) < 0) groups.reverse();
  return groups.filter((group) => group.items.length > 0);
}
