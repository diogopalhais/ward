import { Bot, Gauge } from "lucide-react";
import { cn } from "@/lib/utils";

export type PhoneTab = "sessions" | "overview";

/** The phone's two pages: your sessions, and the totals with the shared panels. */
export function PhoneTabs({ tab, onTab, waiting, questions }: { tab: PhoneTab; onTab: (t: PhoneTab) => void; waiting: number; questions: number }) {
  const items = [
    { id: "sessions", label: "Sessions", icon: Bot, n: waiting, what: "waiting on you", hot: true },
    { id: "overview", label: "Overview", icon: Gauge, n: questions, what: questions === 1 ? "question that can wait" : "questions that can wait", hot: false },
  ] as const;
  return (
    <nav aria-label="Pages" className="phone-tabs sticky bottom-0 z-20 mt-auto grid grid-cols-2 border-t border-border bg-background/95 backdrop-blur">
      {items.map(({ id, label, icon: Icon, n, what, hot }) => (
        <button
          key={id}
          type="button"
          aria-current={tab === id ? "page" : undefined}
          onClick={() => {
            onTab(id);
            scrollTo(0, 0);
          }}
          className={cn(
            "flex h-11 items-center justify-center gap-1.5 text-[12px] focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring",
            tab === id ? "font-medium text-foreground" : "text-muted-foreground",
          )}
        >
          <Icon size={16} strokeWidth={2} aria-hidden className={cn(tab === id && "text-primary")} />
          {label}
          {n > 0 && (
            <span className={cn("font-mono text-[11px] tabular-nums", hot ? "text-status-waiting-foreground" : "text-subtle-foreground")}>
              {n}
              <span className="sr-only"> {what}</span>
            </span>
          )}
        </button>
      ))}
    </nav>
  );
}
