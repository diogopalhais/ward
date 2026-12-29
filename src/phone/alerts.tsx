// Alerts on this phone: the bell in the header, its panel, and the card that an alert opens.

import { Bell, BellOff } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { cn } from "@/lib/utils";
import { reveal } from "../reveal.ts";
import { PHONE } from "./on.ts";

const demo = new URLSearchParams(location.search).has("demo");
const ASKED = "ward.alerts.asked";

export const standalone = matchMedia("(display-mode: standalone)").matches || (navigator as { standalone?: boolean }).standalone === true;
export const apple = /iPhone|iPad/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);

async function save(subscription: PushSubscription | null) {
  const res = await fetch("/alerts", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ subscription }) });
  if (!res.ok) throw new Error((await res.text()) || "That did not work. Try again.");
}

/** Whether this phone takes alerts. Until you decide, the panel is open. */
export function useAlerts() {
  const [on, setOn] = useState<boolean>();
  const [key, setKey] = useState<string>();
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState<boolean>();
  useEffect(() => {
    if (!PHONE) return;
    if (demo) return setOn(true);
    void (async () => {
      const res = await fetch("/me").catch(() => undefined);
      if (!res?.ok) return;
      const me = (await res.json()) as { alerts: boolean; publicKey: string };
      // Turned off in the phone's settings: the Mac does not know yet.
      const here = me.alerts && "serviceWorker" in navigator && !!(await (await navigator.serviceWorker.ready).pushManager?.getSubscription());
      setKey(me.publicKey);
      setOn(here);
    })();
  }, []);

  const show = open ?? (on === false && localStorage.getItem(ASKED) !== "1");
  const close = useCallback((next: boolean) => {
    if (!next) localStorage.setItem(ASKED, "1");
    setOpen(next);
  }, []);

  async function toggle() {
    setError(undefined);
    setBusy(true);
    try {
      const worker = await navigator.serviceWorker.ready;
      if (on) {
        await save(null);
        await (await worker.pushManager.getSubscription())?.unsubscribe();
      } else {
        if ((await Notification.requestPermission()) !== "granted") throw new Error("Alerts are blocked. Allow them for Ward in your phone’s settings.");
        await save(await worker.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key }));
      }
      setOn(!on);
      close(false);
    } catch (e) {
      setError((e as Error).message);
    }
    setBusy(false);
  }
  return { on, open: show, setOpen: close, toggle, busy, error };
}
type Alerts = ReturnType<typeof useAlerts>;

export function AlertsButton({ alerts: a }: { alerts: Alerts }) {
  const Icon = a.on ? Bell : BellOff;
  return (
    <button
      type="button"
      aria-expanded={a.open}
      aria-controls="alerts"
      aria-label={a.on ? "Alerts on this phone: on" : "Alerts on this phone: off"}
      onClick={() => a.setOpen(!a.open)}
      className={cn(
        "-my-2 grid w-9 shrink-0 place-items-center rounded-md text-muted-foreground focus-visible:outline-2 focus-visible:outline-ring",
        a.open && "bg-foreground/[0.07] text-foreground",
      )}
    >
      <Icon size={16} strokeWidth={2} aria-hidden />
    </button>
  );
}

export function AlertsPanel({ alerts: a }: { alerts: Alerts }) {
  const can = "PushManager" in window;
  const button = "rounded-md border px-3 font-medium focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring";
  return (
    <section id="alerts" aria-label="Alerts on this phone" className="px-4 pb-3 text-[12px] leading-[18px]">
      <p className="text-muted-foreground">
        {!can
          ? apple && !standalone
            ? "For alerts, tap Share, then Add to Home Screen, and open Ward from there."
            : "This browser cannot show alerts."
          : a.on
            ? "This phone gets an alert when a session has waited 10 seconds."
            : "Get an alert on this phone when a session waits on you."}
      </p>
      <div className="mt-2 flex gap-2">
        {can && (
          <button
            type="button"
            disabled={a.busy}
            onClick={a.toggle}
            className={cn(button, a.on ? "border-border bg-card" : "border-transparent bg-primary text-primary-foreground disabled:bg-primary/60")}
          >
            {a.on ? "Turn off alerts" : "Turn on alerts"}
          </button>
        )}
        <button type="button" onClick={() => a.setOpen(false)} className={cn(button, "border-transparent text-muted-foreground")}>
          {a.on || !can ? "Close" : "Not now"}
        </button>
      </div>
      {a.error && (
        <p role="alert" className="mt-2 text-destructive">
          {a.error}
        </p>
      )}
    </section>
  );
}

/** Shows the card of the session that an alert named, once its card is here. */
export function useAlertTarget(ready: boolean) {
  const target = useRef(new URLSearchParams(location.hash.slice(1)).get("s"));
  useEffect(() => {
    if (!ready) return;
    const show = () => {
      if (!target.current) return;
      reveal(target.current);
      target.current = null;
      history.replaceState(null, "", location.pathname + location.search);
    };
    show();
    if (!PHONE) {
      // Ward's app asks an open page for a card this way.
      const onHash = () => {
        target.current = new URLSearchParams(location.hash.slice(1)).get("s");
        show();
      };
      addEventListener("hashchange", onHash);
      return () => removeEventListener("hashchange", onHash);
    }
    const onMessage = (e: MessageEvent) => typeof e.data?.show === "string" && reveal(e.data.show);
    navigator.serviceWorker?.addEventListener("message", onMessage);
    return () => navigator.serviceWorker?.removeEventListener("message", onMessage);
  }, [ready]);
}
