import { useGT, T } from "gt-react";
import { DownloadIcon } from "lucide-react";
import { useId, useState } from "react";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
  DialogTrigger,
} from "../ui/dialog";
import { Label } from "../ui/label";
import { Switch } from "../ui/switch";
import { Toggle, ToggleGroup } from "../ui/toggle-group";
import { EXPORT_MIME, exportFileName, serializeExport, type ExportFormat } from "./harnessExport";
import type { EventData } from "./trajectory";

// The preview only needs enough to show the shape; the download is always complete.
const PREVIEW_CHARS = 40_000;

function download(fileName: string, content: string, mime: string) {
  const url = URL.createObjectURL(new Blob([content], { type: mime }));
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = fileName;
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const FORMATS: readonly ExportFormat[] = ["json", "jsonl", "markdown"];

export function ExportButton({
  events,
}: {
  events: readonly (EventData & { turn: number; role: string })[];
}) {
  const gt = useGT();
  const [open, setOpen] = useState(false);
  const [format, setFormat] = useState<ExportFormat>("json");
  const [redact, setRedact] = useState(true);
  const [includeToolOutput, setIncludeToolOutput] = useState(false);
  const redactId = useId();
  const [hideHome, setHideHome] = useState(true);
  const [hideEnv, setHideEnv] = useState(true);
  const homeId = useId();
  const envId = useId();
  const toolOutputId = useId();
  const labels: Record<ExportFormat, string> = {
    json: gt`JSON`,
    jsonl: gt`JSONL`,
    markdown: gt`Markdown`,
  };
  const options = { format, redact, hideHome, hideEnv, includeToolOutput };
  // The dialog body mounts only while open, so the serialization runs only for a visible preview.
  const content = open ? serializeExport(events, options) : "";
  const preview =
    content.length > PREVIEW_CHARS
      ? `${content.slice(0, PREVIEW_CHARS)}\n\n${gt`… preview shortened; the download includes everything.`}`
      : content;

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (next) {
          setRedact(true);
          setHideHome(true);
          setHideEnv(true);
          setIncludeToolOutput(false);
        }
        setOpen(next);
      }}
    >
      <DialogTrigger
        render={<Button size="compact" variant="outline" disabled={events.length === 0} />}
      >
        <DownloadIcon aria-hidden />
        <T>Export</T>
      </DialogTrigger>
      <DialogPopup className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>
            <T>Export trajectory</T>
          </DialogTitle>
          <DialogDescription>
            <T>
              Choose a format. Secrets, home paths and environment values are redacted by default.
            </T>
          </DialogDescription>
        </DialogHeader>
        <DialogPanel>
          <div className="flex flex-col gap-4">
            <div className="flex flex-wrap items-center gap-4">
              <ToggleGroup
                aria-label={gt`Export format`}
                value={[format]}
                onValueChange={(next) => {
                  const value = next[0];
                  if (value && (FORMATS as readonly string[]).includes(value))
                    setFormat(value as ExportFormat);
                }}
              >
                {FORMATS.map((item) => (
                  <Toggle key={item} value={item}>
                    {labels[item]}
                  </Toggle>
                ))}
              </ToggleGroup>
              <div className="flex items-center gap-2">
                <Switch id={redactId} checked={redact} onCheckedChange={setRedact} size="sm" />
                <Label htmlFor={redactId}>
                  <T>Redact secrets</T>
                </Label>
              </div>
              <div className="flex items-center gap-2">
                <Switch id={homeId} checked={hideHome} onCheckedChange={setHideHome} size="sm" />
                <Label htmlFor={homeId}>
                  <T>Hide home paths</T>
                </Label>
              </div>
              <div className="flex items-center gap-2">
                <Switch id={envId} checked={hideEnv} onCheckedChange={setHideEnv} size="sm" />
                <Label htmlFor={envId}>
                  <T>Hide environment variables</T>
                </Label>
              </div>
              <div className="flex items-center gap-2">
                <Switch
                  id={toolOutputId}
                  checked={includeToolOutput}
                  onCheckedChange={setIncludeToolOutput}
                  size="sm"
                />
                <Label htmlFor={toolOutputId}>
                  <T>Include tool output</T>
                </Label>
              </div>
            </div>
            <pre
              aria-label={gt`Export preview`}
              className="max-h-96 overflow-auto rounded-md border bg-muted/40 p-3 font-mono text-xs whitespace-pre-wrap break-all"
            >
              {preview}
            </pre>
          </div>
        </DialogPanel>
        <DialogFooter>
          <Button variant="outline" onClick={() => setOpen(false)}>
            <T>Cancel</T>
          </Button>
          <Button
            onClick={() =>
              download(exportFileName(format, new Date()), content, EXPORT_MIME[format])
            }
          >
            <DownloadIcon aria-hidden />
            <T>Download</T>
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
