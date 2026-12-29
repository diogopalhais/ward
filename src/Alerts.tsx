import { Bell, BellOff } from "lucide-react";
import { useState } from "react";
import type { NotifyOn } from "../core/types.ts";

const demo = new URLSearchParams(location.search).has("demo");

/** How this Mac tells you about a session when you do not look at Ward. */
export function AlertsButton({ on, open, onToggle }: { on: boolean; open: boolean; onToggle: () => void }) {
  const Icon = on ? Bell : BellOff;
  return (
    <button
      type="button"
      aria-expanded={open}
      aria-controls="mac-alerts"
      aria-label={on ? "Alerts on this Mac" : "Alerts on this Mac: all off"}
      title={on ? "Alerts on this Mac" : "Alerts on this Mac: all off"}
      onClick={onToggle}
      className="relative -my-1 -mr-1.5 grid size-6 shrink-0 place-items-center self-center rounded-md text-subtle-foreground transition-colors hover:bg-foreground/5 hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring aria-expanded:bg-foreground/5 aria-expanded:text-foreground"
    >
      <Icon size={14} strokeWidth={2} aria-hidden />
    </button>
  );
}

export function AlertsPanel({ sound, notify }: { sound: boolean; notify: NotifyOn }) {
  const [busy, setBusy] = useState<string>();
  const [error, setError] = useState<string>();

  async function change(what: string, body: object) {
    if (demo) return;
    setBusy(what);
    setError(undefined);
    try {
      const res = await fetch("/api/alerts", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      if (!res.ok) setError((await res.text()) || "Ward could not change this.");
    } catch {
      setError("Ward's server does not answer.");
    }
    setBusy(undefined);
  }

  const row = (what: "sound" | keyof NotifyOn, checked: boolean, label: string) => (
    <label className="flex min-h-6 items-center gap-2 text-foreground">
      <input type="checkbox" checked={checked} disabled={!!busy} onChange={(e) => change(what, { [what]: e.target.checked })} />
      {label}
    </label>
  );

  return (
    <section id="mac-alerts" aria-label="Alerts on this Mac" className="px-4 pb-3 text-[12px] leading-[18px]">
      <fieldset>
        <legend className="mb-1 font-medium text-foreground">When a session needs you</legend>
        {row("sound", sound, "Play a sound")}
        {row("needsYou", notify.needsYou, "Show a notification, if you have not answered after 10 seconds")}
      </fieldset>
      <fieldset className="mt-2">
        <legend className="mb-1 font-medium text-foreground">When a session finishes</legend>
        {row("finished", notify.finished, "Show a notification, if it worked for over a minute")}
      </fieldset>
      <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1">
        <button
          type="button"
          disabled={!!busy}
          onClick={() => change("test", { test: true })}
          className="inline-flex h-7 shrink-0 items-center rounded-md border border-border bg-card px-2.5 text-[12px] text-foreground transition-[background-color,color] hover:bg-foreground/5 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:text-subtle-foreground"
        >
          Show a test notification
        </button>
        <p role="status" className="text-muted-foreground">
          {busy && busy !== "sound" ? "The first time, macOS asks if Ward may show notifications." : ""}
        </p>
      </div>
      {error && (
        <p role="alert" className="mt-2 text-destructive">
          {error}
        </p>
      )}
    </section>
  );
}
