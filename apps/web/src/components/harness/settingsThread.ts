export const R3CODE_SETTINGS_THREAD_GROUP_ID = "r3code-settings";
export const R3CODE_SETTINGS_THREAD_TITLE = "R3Code Settings";

export const isR3CodeSettingsThread = (thread: {
  readonly title: string;
  readonly group?: { readonly id: string } | null | undefined;
}): boolean =>
  thread.group?.id === R3CODE_SETTINGS_THREAD_GROUP_ID ||
  thread.title.trim() === R3CODE_SETTINGS_THREAD_TITLE;

/** Hide a No project group when its only thread was the R3Code Settings thread. */
export function withoutSettingsOnlyScratchGroup<
  TGroup extends {
    readonly isScratch?: boolean | undefined;
    readonly memberProjectRefs: ReadonlyArray<{
      readonly environmentId: string;
      readonly projectId: string;
    }>;
  },
  TThread extends {
    readonly environmentId: string;
    readonly projectId: string;
    readonly title: string;
    readonly group?: { readonly id: string } | null | undefined;
  },
>(groups: ReadonlyArray<TGroup>, threads: ReadonlyArray<TThread>): TGroup[] {
  const visibleThreads = threads.filter((thread) => !isR3CodeSettingsThread(thread));
  const settingsThreads = threads.filter(isR3CodeSettingsThread);
  return groups.filter((group) => {
    if (!group.isScratch) return true;
    const hasVisibleThread = group.memberProjectRefs.some((ref) =>
      visibleThreads.some(
        (thread) =>
          thread.environmentId === ref.environmentId && thread.projectId === ref.projectId,
      ),
    );
    if (hasVisibleThread) return true;
    return !settingsThreads.some((thread) =>
      group.memberProjectRefs.some(
        (ref) => ref.environmentId === thread.environmentId && ref.projectId === thread.projectId,
      ),
    );
  });
}
