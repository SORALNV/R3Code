# R3Code UI features to keep

Re-read on every upstream merge, and checked by
`bash .github/scripts/check-r3code-ui.sh` (wired into the release workflow).
One row per feature: what it does, the file, and an exact string proving it is
still there. Add a row for every new R3Code UI change; keep markers short and
stable. The T3 engine is never modified.

| Feature                                                            | File                                              | Marker                                          |
| ------------------------------------------------------------------ | ------------------------------------------------- | ----------------------------------------------- |
| Usage page lists the Mistral Vibe and Fireworks Nexus providers    | `apps/web/src/components/usage/usageProviders.ts` | `label: "Mistral Vibe"`                         |
| Usage limits cards follow the provider checklist                   | `apps/web/src/components/usage/UsageLimits.tsx`   | `hiddenProviders.has("fireworksNexus")`         |
| Context input graph includes provider turns without reported usage | `apps/web/src/components/harness/contextModel.ts` | `turnInputSeries`                               |
| Studio usage summary merges Fireworks Nexus sessions               | `apps/web/studio/usage_summary.py`                | `_parse_dsh_fireworks`                          |
| Sidebar keeps the analysis and settings chat launchers             | `apps/web/src/components/Sidebar.tsx`             | `<AnalyticsLauncher thread={routeThreadRef} />` |
| Bar chart legend keeps a fixed slot per part                       | `apps/web/src/components/harness/ContextView.tsx` | `legendSlotNames`                               |
