import { type Msg, msg } from "gt-react";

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
