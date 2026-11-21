import { useId } from "react";
import { Status } from "@/app/(app)/settings/Status";
import { cn } from "@/lib/utils";

export type StatusProps = React.ComponentProps<typeof Status>;

/** Frame shared by all titled cards: heading, optional state (icon + word + colour, U3), body, buttons. */
export function CardShell({
  title,
  status,
  actions,
  children,
}: {
  title: React.ReactNode;
  status?: StatusProps;
  actions?: React.ReactNode;
  children?: React.ReactNode;
}) {
  const id = useId();
  return (
    <article
      aria-labelledby={id}
      className={cn("flex flex-col gap-3 rounded-xl border bg-surface p-4", status?.tone === "amber" && "border-amber/50")}
    >
      <header className="flex flex-wrap items-center justify-between gap-2">
        <h3 id={id} className="text-sm font-semibold">
          {title}
        </h3>
        {status && <Status {...status} />}
      </header>
      {children}
      {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
    </article>
  );
}
