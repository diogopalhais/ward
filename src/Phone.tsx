import { Smartphone } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { renderSVG } from "uqr";
import { cn } from "@/lib/utils";
import { duration } from "./format.ts";

interface PhoneState {
  tailscale: { installed: boolean; running: boolean; url?: string; public?: boolean };
  code?: { text: string; until: number };
  details: boolean;
  devices: { id: string; name: string; addedAt: number; seenAt: number; alerts: boolean }[];
}

const demo = new URLSearchParams(location.search).has("demo");
const DEMO: PhoneState = {
  tailscale: { installed: true, running: true, url: "https://my-mac.example.ts.net:29276/" },
  code: { text: "K7QM-3XPA", until: Date.now() + 9 * 60_000 },
  details: false,
  devices: [{ id: "d1", name: "iPhone", addedAt: Date.now() - 86_400_000, seenAt: Date.now() - 120_000, alerts: true }],
};

const button =
  "inline-flex h-7 shrink-0 items-center rounded-md border border-border bg-card px-2.5 text-[12px] text-foreground transition-[background-color,color] hover:bg-foreground/5 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:text-subtle-foreground";

export function PhoneButton({ open, onToggle }: { open: boolean; onToggle: () => void }) {
  return (
    <button
      type="button"
      aria-expanded={open}
      aria-controls="phone"
      aria-label="Answer from your phone"
      title="Answer from your phone"
      onClick={onToggle}
      className="relative -my-1 grid size-6 shrink-0 place-items-center self-center rounded-md text-subtle-foreground transition-colors hover:bg-foreground/5 hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring aria-expanded:bg-foreground/5 aria-expanded:text-foreground"
    >
      <Smartphone size={14} strokeWidth={2} aria-hidden />
    </button>
  );
}

/** Sets up answers from your phone: the address, the pairing code and the paired phones. */
export function PhonePanel({ now }: { now: number }) {
  const [state, setState] = useState<PhoneState | undefined>(demo ? DEMO : undefined);
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);

  const call = useCallback(async (body?: object) => {
    if (demo) return;
    const res = await fetch("/api/phone", body && { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }).catch(() => undefined);
    if (res?.ok) {
      setState(await res.json());
      return undefined;
    }
    return (res && (await res.text())) || "Could not reach the Ward server.";
  }, []);
  // Looks again while the panel is open, so a phone that pairs shows by itself.
  useEffect(() => {
    void call().then(setError);
    const timer = setInterval(() => void call(), 3000);
    return () => clearInterval(timer);
  }, [call]);

  async function change(body: object) {
    setBusy(true);
    setError(await call(body));
    setBusy(false);
  }

  const { installed, running, url, public: open } = state?.tailscale ?? {};
  const code = state?.code && state.code.until > now ? state.code : undefined;
  return (
    <section id="phone" aria-label="Answer from your phone" className="px-4 pb-3 text-[12px] leading-[18px]">
      {!state && !error && <p className="text-subtle-foreground">Looking for Tailscale…</p>}
      {state && (
        <div className="flex max-w-xl flex-col gap-3">
          {!url && (
            <div>
              <p className="font-medium text-foreground">Answer from your phone</p>
              <p className="mt-0.5 text-muted-foreground">
                {!installed
                  ? "Ward uses Tailscale, a private network between your own devices. Install it on this Mac and on your phone, and sign in on both."
                  : !running
                    ? "Tailscale is installed but not connected. Open it and sign in, on this Mac and on your phone."
                    : "Ward gets an https address that only devices in your Tailscale network can open. Each phone also needs a code from here."}
              </p>
              <div className="mt-2">
                {!installed ? (
                  <a href="https://tailscale.com/download" target="_blank" rel="noreferrer" className={button}>
                    Get Tailscale
                  </a>
                ) : (
                  running && (
                    <button type="button" disabled={busy} onClick={() => change({ action: "serve", on: true })} className={button}>
                      {busy ? "Turning on…" : "Turn on the phone page"}
                    </button>
                  )
                )}
              </div>
            </div>
          )}
          {open && (
            <p className="text-status-waiting-foreground">Tailscale Funnel makes this address public. Ward refuses requests from the internet, but turn Funnel off for this port.</p>
          )}
          {url && (
            <div className="flex flex-wrap items-start gap-3">
              {code && (
                <img
                  alt="QR code that opens the phone page with this code"
                  width={112}
                  height={112}
                  src={`data:image/svg+xml,${encodeURIComponent(renderSVG(`${url}#code=${code.text}`, { border: 2 }))}`}
                  className="size-28 shrink-0 rounded-md bg-white"
                />
              )}
              <div className="min-w-0 flex-1 basis-48">
                {code ? (
                  <>
                    <p className="font-mono text-[18px] leading-6 tracking-wider text-foreground">{code.text}</p>
                    <p className="text-muted-foreground tabular-nums">Pairs one phone. Expires in {duration(code.until - now)}.</p>
                    <p className="mt-1 text-muted-foreground">Scan it with Tailscale on. On an iPhone, add the page to the Home Screen first, then type the code there.</p>
                  </>
                ) : (
                  <p className="text-muted-foreground">Make a code, then open the address on your phone.</p>
                )}
                <p className="mt-1 font-mono text-[11px] break-all text-subtle-foreground select-text">{url}</p>
                <div className="mt-2 flex flex-wrap gap-1.5">
                  <button type="button" disabled={busy} onClick={() => change({ action: "pair" })} className={button}>
                    {code ? "New code" : "Pair a phone"}
                  </button>
                  <button type="button" disabled={busy} onClick={() => change({ action: "serve", on: false })} className={cn(button, "text-muted-foreground")}>
                    Turn off the phone page
                  </button>
                </div>
              </div>
            </div>
          )}
          {state.devices.length > 0 && (
            <div>
              <p className="font-medium text-foreground">Paired phones</p>
              <ul className="mt-1 flex flex-col gap-1">
                {state.devices.map((d) => (
                  <li key={d.id} className="flex min-w-0 items-center gap-2">
                    <span className="min-w-0 flex-1 truncate text-muted-foreground tabular-nums">
                      <span className="text-foreground">{d.name}</span> · {d.alerts ? "alerts on" : "alerts off"} · seen {duration(Math.max(0, now - d.seenAt))} ago
                    </span>
                    <button type="button" disabled={busy} aria-label={`Remove ${d.name}`} onClick={() => change({ action: "remove", id: d.id })} className={button}>
                      Remove
                    </button>
                  </li>
                ))}
              </ul>
              <label className="mt-2 flex min-h-6 items-center gap-2 text-foreground">
                <input type="checkbox" checked={state.details} disabled={busy} onChange={(e) => change({ action: "details", on: e.target.checked })} />
                Show in alerts what the session asks
              </label>
              {state.devices.some((d) => d.alerts) && (
                <button type="button" disabled={busy} onClick={() => change({ action: "test" })} className={cn(button, "mt-1")}>
                  Send a test alert
                </button>
              )}
            </div>
          )}
        </div>
      )}
      {error && (
        <p role="alert" className="mt-2 break-words text-destructive">
          {error}
        </p>
      )}
    </section>
  );
}
