import { msg, type Msg } from "gt-react";

import {
  isDefaultThreadDetailsOrder,
  moveThreadDetailsBlock,
  type ThreadDetailsBlockId,
} from "../chat/threadDetailsItems";

const TITLES = { environment: msg("Environment"), usage: msg("Usage") } as const;

type SectionTitle = keyof typeof TITLES;

const SECTION_OF_BLOCK: Partial<Record<ThreadDetailsBlockId, SectionTitle>> = {
  environment: "environment",
  workspace: "environment",
  openIn: "environment",
  scripts: "environment",
  branch: "environment",
  git: "environment",
  repositories: "environment",
  usage: "usage",
  context: "usage",
  machineLoad: "usage",
};

export interface DetailsSection {
  readonly id: string;
  /** Absent when the block shows its own title (servers, tasks…). */
  readonly title: string | Msg | null;
  readonly blocks: ThreadDetailsBlockId[];
}

/** Groups blocks by section: a section sits where its first block sits. */
export function detailsSections(order: ReadonlyArray<ThreadDetailsBlockId>): DetailsSection[] {
  const sections = new Map<string, DetailsSection>();
  for (const block of order) {
    const name = SECTION_OF_BLOCK[block];
    const id = name ?? block;
    const section = sections.get(id);
    if (section) section.blocks.push(block);
    else sections.set(id, { id, title: name ? TITLES[name] : null, blocks: [block] });
  }
  return [...sections.values()];
}

/** Within its section a row moves alone; into another section it brings its whole section. */
export function moveBlockBetweenSections(
  order: ReadonlyArray<ThreadDetailsBlockId>,
  block: ThreadDetailsBlockId,
  target: ThreadDetailsBlockId,
): ThreadDetailsBlockId[] {
  const sections = detailsSections(order);
  const row = sections.flatMap((section) => section.blocks);
  const from = sections.findIndex((section) => section.blocks.includes(block));
  const to = sections.findIndex((section) => section.blocks.includes(target));
  if (from === -1 || to === -1) return [...order];
  if (from === to) {
    return [...moveThreadDetailsBlock(row, block, target)] as ThreadDetailsBlockId[];
  }
  sections.splice(to, 0, ...sections.splice(from, 1));
  const next = sections.flatMap((section) => section.blocks);
  return isDefaultThreadDetailsOrder(next) ? [] : next;
}

export function setSectionCollapsed(
  collapsed: ReadonlyArray<string>,
  id: string,
  value: boolean,
): ReadonlyArray<string> {
  if (value) return collapsed.includes(id) ? collapsed : [...collapsed, id];
  return collapsed.includes(id) ? collapsed.filter((entry) => entry !== id) : collapsed;
}

export function contextUsedPercent(usedPercentage: number | null): number | null {
  return usedPercentage === null ? null : Math.round(Math.max(0, Math.min(100, usedPercentage)));
}
