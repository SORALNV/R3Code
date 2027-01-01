# R3Code UI features to keep

Re-read on every upstream merge, and checked by
`bash .github/scripts/check-r3code-ui.sh` (wired into the release workflow).
One row per feature: what it does, the file, and an exact string proving it is
still there. Add a row for every new R3Code UI change; keep markers short and
stable. The T3 engine is never modified.

| Feature                                                             | File                                                            | Marker                                          |
| ------------------------------------------------------------------- | --------------------------------------------------------------- | ----------------------------------------------- |
| Usage page lists the Mistral Vibe and Fireworks Nexus providers     | `apps/web/src/components/usage/usageProviders.ts`               | `label: "Mistral Vibe"`                         |
| Usage limits cards follow the provider checklist                    | `apps/web/src/components/usage/UsageLimits.tsx`                 | `hiddenProviders.has("fireworksNexus")`         |
| Context input graph includes provider turns without reported usage  | `apps/web/src/components/harness/contextModel.ts`               | `turnInputSeries`                               |
| Studio usage summary merges Fireworks Nexus sessions                | `apps/web/studio/usage_summary.py`                              | `_parse_dsh_fireworks`                          |
| Sidebar keeps the analysis and settings chat launchers              | `apps/web/src/components/Sidebar.tsx`                           | `<AnalyticsLauncher thread={routeThreadRef} />` |
| Bar chart legend keeps a fixed slot per part                        | `apps/web/src/components/harness/ContextView.tsx`               | `legendSlotNames`                               |
| Sidebar groups active threads into inbox sections                   | `apps/web/src/components/Sidebar.tsx`                           | `useInboxSections`                              |
| Classic / Inbox / Projects segment switch above the thread list     | `apps/web/src/components/Sidebar.tsx`                           | `<InboxProjectsSwitch />`                       |
| One-line inbox thread rows with a fixed right column                | `apps/web/src/components/sidebar/SidebarThreadRow.tsx`          | `variant === "inbox"`                           |
| Hover actions reserve their width so the row title never shifts     | `apps/web/src/components/sidebar/SidebarThreadRow.tsx`          | `RowActionButton`                               |
| Archive-all button on the Settled shelf                             | `apps/web/src/components/Sidebar.tsx`                           | `<ArchiveCompleted threads={settledThreads} />` |
| Subchat branch rails under a parent thread                          | `apps/web/src/components/sidebar/subchatTree.ts`                | `export function arrangeTree`                   |
| A folded inbox section keeps the open thread's row visible          | `apps/web/src/components/Sidebar.tsx`                           | `collapsedKeys`                                 |
| One-line composer that grows only for multiline or images           | `apps/web/src/components/chat/ChatComposer.tsx`                 | `data-simple-composer`                          |
| Image attachments delete in one click without shifting the stack    | `apps/web/src/components/chat/ComposerAttachmentStrip.tsx`      | `media-remove`                                  |
| Agent-read images appear as thumbnails on work rows                 | `apps/web/src/components/chat/MessagesTimeline.logic.ts`        | `attachViewedImages`                            |
| Image zoom flies out of the thumbnail                               | `apps/web/src/components/r3code/imageFlight.ts`                 | `createImageFlight`                             |
| Slash menu ranked by use, with the $ trigger kept                   | `apps/web/src/components/r3code/menuSlash.logic.ts`             | `SKILL_USAGE_STORAGE_KEY`                       |
| A running tool keeps its label for a second                         | `apps/web/src/components/r3code/activityLabel.logic.ts`         | `followActivity`                                |
| Round scroll-follow button with a queued-messages badge             | `apps/web/src/components/r3code/ScrollFollowButton.tsx`         | `data-scroll-to-end`                            |
| Thread details group into collapsible sections with summaries       | `apps/web/src/components/r3code/threadDetailsSections.logic.ts` | `moveBlockBetweenSections`                      |
| Voice input: opt-in, any single key, mic on the recording row       | `apps/web/src/components/r3code/voiceSettings.ts`               | `r3code:voice:enabled`                          |
| Streamed replies fade in character by character, on by default      | `apps/web/src/components/r3code/smoothTextSettings.ts`          | `r3code:smooth-text:enabled`                    |
| Subchats nest under their parent from server lineage                | `apps/web/src/components/r3code/useSidebarSubchats.ts`          | `deriveSubchatParents`                          |
| R3 Graphite selectable theme with the J3 palette                    | `apps/web/src/components/r3code/graphiteTheme.ts`               | `r3-graphite`                                   |
| R3 Glass theme with shell vibrancy and a solid fallback             | `apps/web/src/components/r3code/glassTheme.ts`                  | `r3-glass`                                      |
| Charts open on the last 50 turns, never an old position             | `apps/web/src/components/harness/zoom.tsx`                      | `DEFAULT_TURN_WINDOW`                           |
| Usage rows show full-width bars with a pace baseline                | `apps/web/src/components/chat/ThreadDetailsUsage.tsx`           | `UsageBar`                                      |
| Boot splash matches the saved R3 theme                              | `apps/web/index.html`                                           | `r3-glass`                                      |
| Graphite retunes the chart series colors                            | `apps/web/src/components/r3code/graphiteTheme.css`              | `--color-chart-model`                           |
| Server self-update stays blocked in this client                     | `apps/web/src/versionSkew.ts`                                   | `isServerSelfUpdateBlocked`                     |
| The telemetry bar under the composer stays opaque over the timeline | `apps/web/src/components/harness/Telemetry.tsx`                 | `composer-telemetry`                            |
