// From Neon UI (ui.neon.com, MIT). Changed for Ward: the statuses are the
// states of a Claude Code session, and the badge can carry a duration.

import type { ComponentProps } from "react";

import type { ShownState } from "../../../core/needs.ts";
import { cn } from "@/lib/utils";

export type StatusBadgeProps = Omit<ComponentProps<"span">, "children"> & {
  /** State of the session. */
  status: ShownState;
  /** Override the default status text. */
  label?: string;
  /** Shown after the label, dimmer, such as "2m". */
  since?: string;
};

/* ─────────────────────────────────────────────────────────
 * The shared status vocabulary: a square dot and a quiet
 * mono word. Colour lives in the dot. Working breathes: a
 * slow inhale and exhale, never a blink, still under reduced
 * motion. Waiting and "asks you" also darken their words,
 * because they are the ones that need you.
 * ───────────────────────────────────────────────────────── */
const STATUS_LABEL: Record<ShownState, string> = {
  asks: "asks you",
  working: "working",
  waiting: "waiting",
  idle: "idle",
  background: "background",
  ended: "ended",
  unknown: "unknown",
};

const STATUS_DOT: Record<ShownState, string> = {
  asks: "bg-status-waiting",
  working: "neon-status-breathe bg-current text-status-working",
  waiting: "bg-status-waiting",
  idle: "bg-status-idle",
  background: "bg-subtle-foreground/60",
  ended: "bg-subtle-foreground/40",
  unknown: "border border-subtle-foreground",
};

export const StatusBadge = ({ className, label, since, status, ...props }: StatusBadgeProps) => (
  <span
    className={cn(
      // A badge is a filled label with no border: a border means a control you can press.
      "inline-flex shrink-0 items-center gap-1.5 rounded-sm bg-foreground/[0.07] px-1.5 py-px font-mono text-[11px] text-muted-foreground tabular-nums",
      (status === "waiting" || status === "asks") && "bg-status-waiting/15 text-status-waiting-foreground",
      className,
    )}
    data-slot="status-badge"
    data-status={status}
    {...props}
  >
    <span aria-hidden="true" className={cn("size-1.5 shrink-0", STATUS_DOT[status])} />
    {label ?? STATUS_LABEL[status]}
    {since && <span className="text-subtle-foreground">{since}</span>}
  </span>
);
