import { Check, Smartphone } from "lucide-react";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { renderSVG } from "uqr";
import type { NodeState } from "../core/phone/node.ts";
import { cn } from "@/lib/utils";
import { duration } from "./format.ts";

interface PhoneState {
  node: NodeState;
  code?: { text: string; until: number };
  details: boolean;
  devices: { id: string; name: string; addedAt: number; seenAt: number; alerts: boolean }[];
}

const params = new URLSearchParams(location.search);
const demo = params.has("demo");
/** ?demo shows a paired phone; ?demo&phone=signIn (or start, busy, approve, https, get, off, pair) shows that step of the setup. */
function demoState(): PhoneState {
  const at = params.get("phone");
  const account = "me@example.com";
  const url = "https://ward.example.ts.net/";
  const none = { details: false, devices: [] };
  if (at === "start" || at === "busy" || at === "signIn" || at === "approve" || at === "https") {
    return { ...none, node: { step: at, canInstall: true, doing: "Installing Tailscale with Homebrew", link: "https://login.tailscale.com/", account: at === "https" ? account : undefined } };
  }
  if (at === "get" || at === "off" || at === "pair") {
    return { ...none, node: { step: "on", canInstall: true, url, account, phone: at === "pair" ? "on" : at === "off" ? "off" : undefined }, code: { text: "K7QM-3XPA", until: Date.now() + 9 * 60_000 } };
  }
  return {
    node: { step: "on", canInstall: true, url, account, phone: "on" },
    details: false,
    devices: [{ id: "d1", name: "iPhone", addedAt: Date.now() - 86_400_000, seenAt: Date.now() - 120_000, alerts: true }],
  };
}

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

const main = cn(button, "border-transparent bg-primary text-primary-foreground hover:bg-primary/90 disabled:bg-primary/60 disabled:text-primary-foreground");

/** Guides you through answers from your phone, one step at a time, then lists the paired phones. */
export function PhonePanel({ now }: { now: number }) {
  const [state, setState] = useState<PhoneState | undefined>(demo ? demoState : undefined);
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [adding, setAdding] = useState(false);
  const [skipped, setSkipped] = useState(false); // you say the phone is connected, though Ward does not see it

  const call = useCallback(async (body?: object) => {
    if (demo) return;
    const res = await fetch("/api/phone", body && { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }).catch(() => undefined);
    if (res?.ok) {
      setState(await res.json());
      return undefined;
    }
    return (res && (await res.text())) || "Could not reach the Ward server.";
  }, []);
  // Looks again while the panel is open, so each step you finish elsewhere moves the guide on by itself.
  useEffect(() => {
    void call().then(setError);
    const timer = setInterval(() => void call(), 2000);
    return () => clearInterval(timer);
  }, [call]);

  const change = useCallback(
    async (body: object) => {
      setBusy(true);
      setError(await call(body));
      setBusy(false);
    },
    [call],
  );

  const node = state?.node;
  const devices = state?.devices ?? [];
  const on = node?.step === "on";
  const phone = node?.phone === "on" || skipped;
  const code = state?.code && state.code.until > now ? state.code : undefined;
  const pairing = on && (devices.length === 0 || adding);
  // The guide shows a code as soon as it can be used. Once: after 10 minutes you ask for the next.
  const asked = useRef(false);
  useEffect(() => {
    if (!pairing || asked.current || demo) return;
    asked.current = true;
    if (!code) void change({ action: "pair" });
  }, [pairing, code, change]);
  // A phone that pairs ends the "add another" view.
  const count = useRef(devices.length);
  useEffect(() => {
    if (devices.length > count.current) setAdding(false);
    count.current = devices.length;
  }, [devices.length]);

  const shown = error ?? node?.error;
  return (
    <section id="phone" aria-label="Answer from your phone" className="max-h-[calc(100dvh-3.5rem)] overflow-y-auto px-4 pb-3 text-[12px] leading-[18px]">
      {!state && !error && <p className="text-subtle-foreground">Looking at the setup…</p>}
      {node && (
        <div className="flex max-w-xl flex-col gap-3">
          {node.public && (
            <p className="text-status-waiting-foreground">Tailscale Funnel makes this address public. Ward refuses requests from the internet, but turn Funnel off for this port.</p>
          )}
          {(!on || pairing) && (
            <div>
              <p className="font-medium text-foreground">{devices.length ? "Pair another phone" : "Answer from your phone"}</p>
              {!devices.length && <p className="mt-0.5 text-muted-foreground">Your phone reaches this Mac through Tailscale, a private network between your own devices. It is free for personal use.</p>}
              <ol className="mt-3 flex flex-col gap-3">
                <Step n={1} title="Connect this Mac" state={on ? "done" : "now"} note={on ? node.account : undefined}>
                  <Connect node={node} busy={busy} change={change} />
                </Step>
                <Step n={2} title="Connect your phone" state={!on ? "later" : phone ? "done" : "now"}>
                  {node.phone === "off" && (
                    <p role="status" className="mb-2 text-status-waiting-foreground">
                      Your phone is signed in, but Tailscale is off on it. Open the Tailscale app on your phone and turn it on.
                    </p>
                  )}
                  <div className="flex flex-wrap items-start gap-3">
                    <Qr alt="QR code for the Tailscale app" text="https://tailscale.com/download" />
                    <div className="min-w-0 flex-1 basis-44 text-muted-foreground">
                      <p>Scan this to get the Tailscale app. Open it and sign in{node.account ? " with the same account:" : " with the same account."}</p>
                      {node.account && <p className="break-all text-foreground select-text">{node.account}</p>}
                      <p className="mt-1">This step completes when your phone connects.</p>
                      <button type="button" onClick={() => setSkipped(true)} className={cn(button, "mt-2")}>
                        My phone is connected
                      </button>
                    </div>
                  </div>
                </Step>
                <Step n={3} title="Pair your phone" state={on && phone ? "now" : "later"}>
                  <div className="flex flex-wrap items-start gap-3">
                    {code && node.url && <Qr alt="QR code that opens Ward on your phone" text={`${node.url}#code=${code.text}`} />}
                    <div className="min-w-0 flex-1 basis-44 text-muted-foreground">
                      {code ? (
                        <>
                          <p>Scan this to open Ward. On an iPhone, tap Share, then Add to Home Screen, and open Ward from there. Then type the code:</p>
                          <p className="mt-1 font-mono text-[18px] leading-6 tracking-wider text-foreground select-text">{code.text}</p>
                          <p className="tabular-nums">It pairs one phone and expires in {duration(code.until - now)}.</p>
                          <p className="mt-1 text-subtle-foreground">The address opens only on devices with Tailscale on, so usually not on this Mac:</p>
                          <p className="font-mono text-[12px] break-all text-subtle-foreground select-text">{node.url}</p>
                        </>
                      ) : (
                        <>
                          <p>The last code was used or has expired.</p>
                          <button type="button" disabled={busy} onClick={() => change({ action: "pair" })} className={cn(button, "mt-2")}>
                            Show a new code
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                </Step>
              </ol>
            </div>
          )}
          {devices.length > 0 && (
            <div>
              <p className="font-medium text-foreground">Paired phones</p>
              <ul className="mt-1 flex flex-col gap-1">
                {devices.map((d) => (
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
              {node.phone === "off" && <p className="mt-1 text-status-waiting-foreground">Tailscale is off on your phone, so it cannot open Ward. Turn it on in the Tailscale app.</p>}
              {!devices.some((d) => d.alerts) && <p className="mt-1 text-muted-foreground">For alerts, open Ward on your phone and tap Turn on alerts.</p>}
              <label className="mt-2 flex min-h-6 items-center gap-2 text-foreground">
                <input type="checkbox" checked={state.details} disabled={busy} onChange={(e) => change({ action: "details", on: e.target.checked })} />
                Show in alerts what the session asks
              </label>
            </div>
          )}
          {on && (
            <div className="flex flex-wrap gap-1.5">
              {devices.length > 0 && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => {
                    asked.current = false;
                    setAdding(!adding);
                  }}
                  className={button}
                >
                  {adding ? "Cancel" : "Pair another phone"}
                </button>
              )}
              {devices.some((d) => d.alerts) && (
                <button type="button" disabled={busy} onClick={() => change({ action: "test" })} className={button}>
                  Send a test alert
                </button>
              )}
              <button type="button" disabled={busy} onClick={() => change({ action: "off" })} className={cn(button, "text-muted-foreground")}>
                Turn off the phone page
              </button>
            </div>
          )}
        </div>
      )}
      {shown && (
        <p role="alert" className="mt-2 break-words text-destructive">
          {shown}
        </p>
      )}
    </section>
  );
}

/** One step of the guide. Only the current one shows what to do. */
function Step({ n, title, state, note, children }: { n: number; title: string; state: "done" | "now" | "later"; note?: string; children: ReactNode }) {
  return (
    <li aria-current={state === "now" ? "step" : undefined} className="grid grid-cols-[1.25rem_minmax(0,1fr)] gap-x-2">
      <span
        aria-hidden
        className={cn(
          "grid size-[18px] place-items-center rounded-full border font-mono text-[12px] leading-none",
          state === "done" && "border-transparent text-status-working",
          state === "now" && "border-primary text-primary",
          state === "later" && "border-border text-subtle-foreground",
        )}
      >
        {state === "done" ? <Check size={14} strokeWidth={2.5} /> : n}
      </span>
      <p className={cn("min-w-0 truncate", state === "now" ? "font-medium text-foreground" : "text-muted-foreground")} title={note}>
        {title}
        {state === "done" && <span className="sr-only">, done</span>}
        {note && <span className="text-subtle-foreground"> · {note}</span>}
      </p>
      {state === "now" && <div className="col-start-2 mt-1">{children}</div>}
    </li>
  );
}

/** Step 1: what Ward does by itself, and Tailscale's pages for the parts that need you. */
function Connect({ node, busy, change }: { node: NodeState; busy: boolean; change: (body: object) => void }) {
  const page = (label: string) => (
    <a href={node.link} target="_blank" rel="noreferrer" className={main}>
      {label}
    </a>
  );
  const cancel = (
    <button type="button" disabled={busy} onClick={() => change({ action: "cancel" })} className={cn(button, "text-muted-foreground")}>
      Cancel
    </button>
  );
  const show = (text: string, ...actions: ReactNode[]) => (
    <>
      <p role="status" className="text-muted-foreground">
        {text}
      </p>
      <div className="mt-2 flex flex-wrap gap-1.5">{...actions}</div>
    </>
  );
  switch (node.step) {
    case "busy":
      return show(`${node.doing}…`, cancel);
    case "signIn":
      return show("Sign in on Tailscale’s page, or make an account there. Come back here when it says you are connected.", page("Sign in to Tailscale"), cancel);
    case "approve":
      return show("Your network needs an administrator to approve this Mac. It is called “ward” in the list.", page("Open the list of machines"), cancel);
    case "https":
      return show("Your network does not allow https yet. Allow it on Tailscale’s page; Ward continues by itself.", page("Allow https"), cancel);
    default:
      return node.canInstall
        ? show(
            "Ward sets up a small Tailscale connection of its own. It needs no password, and other devices can reach only Ward’s phone page through it. If Tailscale is missing, Ward installs its command-line tool with Homebrew.",
            <button type="button" disabled={busy} onClick={() => change({ action: "setup" })} className={main}>
              {node.error ? "Try again" : "Connect this Mac"}
            </button>,
          )
        : show(
            "Install the Tailscale app and sign in. Then come back here: Ward finds it by itself.",
            <a href="https://tailscale.com/download/mac" target="_blank" rel="noreferrer" className={main}>
              Get Tailscale
            </a>,
          );
  }
}

function Qr({ text, alt }: { text: string; alt: string }) {
  return <img alt={alt} width={112} height={112} src={`data:image/svg+xml,${encodeURIComponent(renderSVG(text, { border: 2 }))}`} className="size-28 shrink-0 rounded-md bg-white" />;
}
