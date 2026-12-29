import type { OrchestrationV2TurnItem as Item } from "@t3tools/contracts/orchestrationV2";
import { classifyToolActivity } from "@t3tools/shared/toolActivity";

export function toolAction(item: Item) {
  if (item.type === "file_search") return "search";
  const toolName = item.type === "dynamic_tool" ? (item.toolName ?? "") : "";
  const classified = classifyToolActivity({ itemType: item.type, data: { toolName } });
  if (classified !== "other") return classified;
  if (/^(?:edit|multiedit|write|write_file|edit_file|apply_patch|replace_in_file)$/i.test(toolName))
    return "file_change";
  if (/^(?:exec_command|run_command|shell_command)$/i.test(toolName)) return "command";
  if (/^(?:file_search|web_search|search|search_files)$/i.test(toolName)) return "search";
  return classified;
}
export function shellText(item: Item) {
  if (item.type === "command_execution") return item.input.trim();
  if (item.type !== "dynamic_tool" || toolAction(item) !== "command") return "";
  if (typeof item.input === "string") return item.input.trim();
  if (!item.input || typeof item.input !== "object") return "";
  const value =
    "command" in item.input ? item.input.command : "cmd" in item.input ? item.input.cmd : null;
  return typeof value === "string" ? value.trim() : "";
}
export function commandStatus(item: Item) {
  if (item.type === "command_execution") return item.exitCode;
  if (
    item.type !== "dynamic_tool" ||
    toolAction(item) !== "command" ||
    !item.output ||
    typeof item.output !== "object"
  )
    return;
  const value =
    "exitCode" in item.output
      ? item.output.exitCode
      : "exit_code" in item.output
        ? item.output.exit_code
        : null;
  return typeof value === "number" ? value : undefined;
}
