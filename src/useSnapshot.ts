import { useEffect, useRef, useState } from "react";
import type { Snapshot } from "../core/types.ts";
import { PHONE, REFUSED } from "./phone/on.ts";

export type Connection = "connecting" | "open" | "lost";

/** Live snapshots from the watcher, plus a clock that ticks each second for timers. */
export function useSnapshot() {
  const [snapshot, setSnapshot] = useState<Snapshot>();
  const [connection, setConnection] = useState<Connection>("connecting");
  const [now, setNow] = useState(Date.now());
  const ahead = useRef(0); // how far this device's clock is ahead of the Mac's

  useEffect(() => {
    if (new URLSearchParams(location.search).has("demo")) {
      void import("./demo.ts").then(({ demoSnapshot }) => {
        setSnapshot(demoSnapshot());
        setConnection("open");
      });
      return;
    }
    let source: EventSource;
    let timer: ReturnType<typeof setTimeout>;
    const connect = () => {
      clearTimeout(timer);
      source?.close();
      source = new EventSource("/api/stream");
      source.onopen = () => setConnection("open");
      source.onerror = () => {
        setConnection("lost"); // EventSource retries by itself, unless the server refused
        if (!PHONE || source.readyState !== EventSource.CLOSED) return;
        dispatchEvent(new Event(REFUSED));
        timer = setTimeout(connect, 3000);
      };
      source.onmessage = (event) => {
        const next = JSON.parse(event.data) as Snapshot;
        if (PHONE) {
          ahead.current = Date.now() - next.now;
          setNow(next.now);
        }
        setSnapshot(next);
        setConnection("open");
      };
    };
    connect();
    // A phone cuts the connection while the page is hidden: open it again at once when you return.
    const onVisible = () => PHONE && document.visibilityState === "visible" && connect();
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      document.removeEventListener("visibilitychange", onVisible);
      clearTimeout(timer);
      source.close();
    };
  }, []);

  useEffect(() => {
    const id = setInterval(() => setNow(Date.now() - ahead.current), 1000);
    return () => clearInterval(id);
  }, []);

  return { snapshot, connection, now };
}
