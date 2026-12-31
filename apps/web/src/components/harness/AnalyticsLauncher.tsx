import { lazy, Suspense, useState } from "react";
import { ChartNoAxesCombinedIcon } from "lucide-react";
import { useGT } from "gt-react";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { Dialog, DialogPopup, DialogTitle, DialogTrigger } from "../ui/dialog";
import { Button } from "../ui/button";
const Dashboard = lazy(async () => ({ default: (await import("./Analytics")).Analytics }));

export function AnalyticsLauncher({ thread }: { thread: ScopedThreadRef | null }) {
  const gt = useGT();
  const [open, setOpen] = useState(false);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger
        render={
          <Button
            variant="ghost-muted"
            size="compact"
            className="w-full min-w-0 justify-start overflow-hidden pointer-coarse:mt-3 pointer-coarse:h-11"
          />
        }
      >
        <ChartNoAxesCombinedIcon />
        <span className="truncate">{gt`Analytics`}</span>
      </DialogTrigger>
      <DialogPopup className="h-[86dvh] max-w-4xl overflow-hidden">
        <div className="border-b border-border px-4 py-3">
          <DialogTitle>{gt`Analytics`}</DialogTitle>
        </div>
        <Suspense fallback={<p className="p-4">{gt`Loading…`}</p>}>
          <Dashboard thread={thread} bottom={0} onNavigate={() => setOpen(false)} />
        </Suspense>
      </DialogPopup>
    </Dialog>
  );
}
