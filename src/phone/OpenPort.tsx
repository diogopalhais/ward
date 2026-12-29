import { ExternalLink } from "lucide-react";
import { useState } from "react";
import type { Service } from "../../core/types.ts";
import { note } from "../Keyboard.tsx";

const demo = new URLSearchParams(location.search).has("demo");

/** A service's port on the phone. A tap asks the Mac for a link to it, and opens that. */
export function OpenPort({ service: s, port, label }: { service: Service; port: number; label?: string }) {
  const [opening, setOpening] = useState(false);
  const text = (
    <>
      {label && <span className="min-w-0 truncate">{label}</span>}
      <span className="shrink-0 font-mono text-[12px] tabular-nums">:{port}</span>
    </>
  );
  if (!demo && !s.phonePorts?.includes(port)) {
    return <span className="pointer-events-auto relative inline-flex max-w-full items-center gap-1.5 px-1.5 text-[12px] text-subtle-foreground">{text}</span>;
  }

  async function open() {
    if (demo) return;
    setOpening(true);
    const res = await fetch("/api/open-service", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ port }) }).catch(() => undefined);
    const body = res && (await res.text());
    setOpening(false);
    if (res?.ok) location.assign((JSON.parse(body!) as { url: string }).url);
    else note(body || "Could not reach your Mac.");
  }

  return (
    <button
      type="button"
      disabled={opening}
      onClick={open}
      aria-label={`Open ${s.name} on port ${port}`}
      className="pointer-events-auto relative inline-flex max-w-full min-w-0 items-center gap-1.5 rounded-md border border-border bg-card px-2.5 text-[12px] text-foreground focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring active:bg-foreground/10 disabled:text-subtle-foreground"
    >
      {text}
      <ExternalLink size={12} strokeWidth={2} aria-hidden className="shrink-0 text-muted-foreground" />
    </button>
  );
}
