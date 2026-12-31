import { Download } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { UpdateState } from "../core/types.ts";

const demo = new URLSearchParams(location.search).has("demo");

/** The header's button for a newer Ward. It is there only when there is one. */
export function UpdateButton({ update, open, onToggle }: { update: UpdateState; open: boolean; onToggle: () => void }) {
  return (
    <button
      type="button"
      aria-expanded={open}
      aria-controls="update"
      aria-label="Update Ward"
      title={update.error ? "The last update failed" : update.step ?? "There is a newer Ward"}
      onClick={onToggle}
      className="relative -my-1 inline-flex h-6 shrink-0 items-center gap-1 rounded-md border border-border px-1.5 text-[12px] text-foreground transition-[background-color] hover:bg-foreground/5 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring aria-expanded:bg-foreground/5"
    >
      <Download size={12} strokeWidth={2} aria-hidden />
      <span className="@max-[40rem]:sr-only">Update</span>
    </button>
  );
}

export function UpdatePanel({ update }: { update: UpdateState }) {
  const [asked, setAsked] = useState(false);
  const [error, setError] = useState<string>();
  const busy = asked || !!update.step;
  useEffect(() => {
    if (update.step || update.error) setAsked(false); // from here the server says how far it is
  }, [update.step, update.error]);

  async function start() {
    if (demo) return;
    setAsked(true);
    setError(undefined);
    const res = await fetch("/api/update", { method: "POST" }).catch(() => undefined);
    if (res?.ok) return;
    setAsked(false);
    setError((res && (await res.text())) || "Could not reach the Ward server.");
  }

  const failed = error ?? (busy ? undefined : update.error);
  return (
    <section id="update" aria-label="Update Ward" className="px-4 pb-3 text-[12px] leading-[18px]">
      <h2 className="font-medium text-foreground">New in Ward</h2>
      <ul className="mt-1 flex max-h-48 flex-col gap-0.5 overflow-y-auto text-muted-foreground">
        {update.changes.map((title, i) => (
          <li key={i} className="flex gap-1.5">
            <span aria-hidden className="mt-[7px] size-1 shrink-0 rounded-full bg-current opacity-70" />
            <span className="min-w-0 break-words">{title}</span>
          </li>
        ))}
        {update.more > 0 && <li>And {update.more} more</li>}
      </ul>
      <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1">
        <button
          type="button"
          disabled={busy || !!update.blocked}
          onClick={start}
          className="inline-flex h-7 shrink-0 items-center rounded-md bg-primary px-2.5 text-[12px] font-medium text-primary-foreground transition-[background-color] hover:bg-primary/90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:bg-foreground/10 disabled:text-muted-foreground"
        >
          Update and restart
        </button>
        <p role="status" className="min-w-0 text-muted-foreground">
          {busy ? update.step ?? "Starting…" : update.blocked ?? (update.app ? "Your agents keep running. Afterwards, quit Ward.app and open it again." : "Your agents keep running.")}
        </p>
      </div>
      {failed && (
        <p role="alert" className="mt-2 break-words whitespace-pre-wrap text-destructive">
          The update failed, so the version before still runs. {failed}
        </p>
      )}
    </section>
  );
}

/** Loads the page again when the server gives out another build, but not while you write. */
export function useNewBuild(build: string | undefined) {
  const first = useRef<string>(undefined);
  useEffect(() => {
    if (!build) return;
    first.current ??= build;
    if (first.current === build) return;
    const writing = () => [...document.querySelectorAll<HTMLTextAreaElement>("textarea")].some((t) => t.value.trim());
    const load = () => !writing() && location.reload();
    load();
    const timer = setInterval(load, 1000);
    return () => clearInterval(timer);
  }, [build]);
}
