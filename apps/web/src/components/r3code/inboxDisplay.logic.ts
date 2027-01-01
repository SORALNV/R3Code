import { type Msg, msg } from "gt-react";

// Soft enough not to read as a status: no green, amber, or indigo.
export const MACHINE_CLOUD_COLORS = [
  { name: msg("Pink"), value: "#e58ca3" },
  { name: msg("Sky blue"), value: "#86bce0" },
  { name: msg("Peach"), value: "#e0a88a" },
  { name: msg("Lilac"), value: "#c0a6dc" },
  { name: msg("Turquoise"), value: "#76bdb8" },
  { name: msg("Gray"), value: "#c9c5bf" },
] as const;

/** Chosen color, otherwise the first free one in the palette, in a stable order. */
export function machineColors(
  ids: ReadonlyArray<string>,
  chosen: Readonly<Record<string, string>>,
): ReadonlyMap<string, string> {
  const taken = new Set(ids.flatMap((id) => chosen[id] ?? []));
  const free = MACHINE_CLOUD_COLORS.map((color) => color.value).filter((c) => !taken.has(c));
  const palette = free.length > 0 ? free : MACHINE_CLOUD_COLORS.map((color) => color.value);
  let rank = 0;
  return new Map(
    [...ids].sort().map((id) => [id, chosen[id] ?? palette[rank++ % palette.length]!]),
  );
}

export function awaitsResponse(thread: {
  readonly hasPendingApprovals: boolean;
  readonly hasPendingUserInput: boolean;
  readonly pendingSubagentRequest?: unknown;
}): boolean {
  return (
    thread.hasPendingApprovals ||
    thread.hasPendingUserInput ||
    thread.pendingSubagentRequest != null
  );
}

export type SectionInbox = "needsYou" | "done" | "read";
export const INBOX_SECTIONS: ReadonlyArray<{
  readonly id: SectionInbox;
  readonly title: string | Msg;
}> = [
  { id: "needsYou", title: msg({ context: "sidebar section" })`Needs you` },
  { id: "done", title: msg({ context: "sidebar section" })`Done` },
  { id: "read", title: msg({ context: "sidebar section" })`Already read` },
];

/** Groups threads by urgency. A group stays whole, at the place of its most urgent thread. */
export function groupInboxSections<
  Thread extends { readonly group?: { readonly id: string } | null | undefined },
>(
  threads: ReadonlyArray<Thread>,
  sectionOf: (thread: Thread) => SectionInbox,
): ReadonlyArray<{ readonly id: SectionInbox; readonly threads: ReadonlyArray<Thread> }> {
  const rank = (thread: Thread) => INBOX_SECTIONS.findIndex(({ id }) => id === sectionOf(thread));
  const groupRank = new Map<string, number>();
  for (const thread of threads) {
    if (thread.group)
      groupRank.set(
        thread.group.id,
        Math.min(rank(thread), groupRank.get(thread.group.id) ?? INBOX_SECTIONS.length),
      );
  }
  return INBOX_SECTIONS.map(({ id }, index) => ({
    id,
    threads: threads.filter(
      (thread) => (thread.group ? groupRank.get(thread.group.id) : rank(thread)) === index,
    ),
  }));
}
