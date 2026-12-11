import { Route } from "lucide-react";
import { useState, type ReactNode } from "react";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { SortableDragHandle, SortableItem } from "@/components/SortableDragHandle";
import { cn } from "@/lib/utils";

type SortableState = Parameters<Parameters<typeof SortableItem>[0]["children"]>[0];

type HiveLinkRowProps = {
  name: string;
  path: ReactNode;
  pathTitle?: string;
  status: string;
  statusTitle?: string;
  tone: "ok" | "warn" | "down" | "off";
  latency?: ReactNode;
  notices?: ReactNode;
  routeDetails?: ReactNode;
  actions: ReactNode;
  enabledSwitch: ReactNode;
  sortable: SortableState;
  reorderPending: boolean;
};

export function HiveLinkRow({
  name, path, pathTitle, status, statusTitle, tone, latency, notices, routeDetails,
  actions, enabledSwitch, sortable, reorderPending,
}: HiveLinkRowProps) {
  const [open, setOpen] = useState(false);
  const { itemProps, handleProps, isDragging, isDropTarget } = sortable;
  return (
    <article
      {...itemProps}
      className={cn("hive-link-row group/sortable", isDragging && "opacity-55", isDropTarget && "hive-link-row-target")}
    >
      <div className="hive-link-row-icon">
        <Route aria-hidden="true" />
        <SortableDragHandle dragHandleProps={handleProps} visible={isDragging} busy={reorderPending} />
      </div>
      <div className="hive-link-row-summary">
        <h3 className="truncate" title={name}><button type="button" aria-haspopup="dialog" className="hive-link-row-open" onClick={() => setOpen(true)}>{name}</button></h3>
        <div className="truncate" title={pathTitle}>{path}</div>
      </div>
      <div className="hive-link-row-status" data-tone={tone}>
        <span className="hive-link-row-pill" title={statusTitle}>{status}</span>
        {latency != null && <span className="hive-link-row-latency">{latency}</span>}
      </div>
      {open && <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="sm:max-w-lg">
          <DialogTitle>{name}</DialogTitle>
          <DialogDescription>链路详情 · {status}</DialogDescription>
          <div>{path}</div>
          {routeDetails}
          {notices}
          <div className="hive-link-row-actions">{actions}{enabledSwitch}</div>
        </DialogContent>
      </Dialog>}
    </article>
  );
}
