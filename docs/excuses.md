# Excuse-comment backlog

Comments that papered over a hack were deleted by the comment audit
(`/delete-ai-slop`) instead of left to fossilize. Each deferred hack now
carries a `//TODO:` marker at the site (pinned by
`tests/unit/commentRatchet.test.ts`) and a row here. Resolve an entry by
landing the fix, deleting the marker, and deleting its row.

| Location (at audit)                             | Hack the comment excused                                                         | Suggested fix                                                           |
| ----------------------------------------------- | -------------------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| `src/commands/createMovedToPluginCommand.ts:14` | Fallback prompt kept only while the plugin marketplace is private                | Remove the parameter and fallback once the marketplace is public        |
| `src/ink/render-node-to-output.ts:850`          | Scroll-anchor position snap is instant; smooth anchor scrolling was skipped      | Plumb a notify callback at scroll-drain end and animate the anchor seek |
| `src/services/tools/toolExecution.ts:1061`      | MCP tools take a divergent `addToolResult` delivery branch                       | Converge MCP and non-MCP paths on a single `addToolResult` call         |
| `src/utils/contextAnalysis.ts:57`               | "Not sure if this path is still used" fallback for the string-content token path | Confirm the path is dead or covered, then remove it                     |
| `src/utils/diag.ts:1`                           | Whole module is a temporary diagnostic for the duplicate-row bug                 | Root-cause the duplicate-row bug and delete `diag.ts`                   |
| `src/utils/envDynamic.ts:96`                    | Sync `getTerminalWithJetBrainsDetection` kept "for backward compatibility"       | Migrate callers to the async variant and delete the sync one            |
