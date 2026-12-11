import { useId, useState, type ReactNode } from "react";
import { ListFilter } from "lucide-react";
import { Button } from "@/components/ui/button";

export function HiveRuleToolbar({ search, children, activeCount, action }: {
  search: ReactNode;
  children: ReactNode;
  activeCount: number;
  action?: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const filtersId = useId();

  return (
    <div className="hive-rule-toolbar">
      <div className="hive-rule-search">{search}</div>
      <Button
        type="button"
        variant="outline"
        aria-controls={filtersId}
        aria-expanded={open}
        aria-label={activeCount ? `筛选（已设 ${activeCount} 项）` : undefined}
        data-active={open || activeCount > 0 ? "" : undefined}
        onClick={() => setOpen((visible) => !visible)}
      >
        <ListFilter aria-hidden="true" />
        筛选{activeCount > 0 && <span>{activeCount}</span>}
      </Button>
      {action}
      <div id={filtersId} className="hive-rule-filters" hidden={!open}>{children}</div>
    </div>
  );
}
