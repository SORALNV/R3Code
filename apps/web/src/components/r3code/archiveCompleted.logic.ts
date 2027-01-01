import { msg, part, plural } from "gt-react";

import type { MessageResolver } from "~/i18n/messages";

export function archiveQuestion(count: number, m: MessageResolver): string {
  return m(
    msg`${plural(
      { count },
      {
        one: "Archive the settled thread?\nIt stays available in Settings > Archive.",
        other: part`Archive ${{ count }} settled threads?\nThey stay available in Settings > Archive.`,
      },
    )}`,
  );
}

export function archiveFailureMessage(count: number, m: MessageResolver): string {
  return m(
    msg`${plural(
      { count },
      {
        one: part`${{ count }} thread could not be archived`,
        other: part`${{ count }} threads could not be archived`,
      },
    )}`,
  );
}

/** Archives threads one by one without stopping at a failure, and returns the failure count. */
export async function archiveAll<Thread>(
  threads: ReadonlyArray<Thread>,
  archive: (thread: Thread) => Promise<boolean>,
): Promise<number> {
  let failures = 0;
  for (const thread of threads) {
    const succeeded = await archive(thread).catch(() => false);
    if (!succeeded) failures += 1;
  }
  return failures;
}
