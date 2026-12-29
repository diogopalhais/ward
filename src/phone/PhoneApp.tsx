import { useCallback, useEffect, useState } from "react";
import { App } from "../App.tsx";
import { Ward } from "@/components/ward/ward";
import { REFUSED } from "./on.ts";
import { apple, standalone } from "./alerts.tsx";

const demo = new URLSearchParams(location.search).has("demo");

/** Ward on your phone: the code first, then the same interface as on the Mac. */
export function PhoneApp() {
  const [state, setState] = useState<"starting" | "pair" | "ready">(demo ? "ready" : "starting");
  const [problem, setProblem] = useState<string>();

  const check = useCallback(async () => {
    if (demo) return;
    const res = await fetch("/me").catch(() => undefined);
    if (res?.ok) setState("ready");
    else if (res?.status === 401) setState("pair");
    setProblem(res?.ok || res?.status === 401 ? undefined : "Could not reach your Mac. Is it awake? Trying again…");
  }, []);
  useEffect(() => {
    void check();
    addEventListener(REFUSED, check);
    return () => removeEventListener(REFUSED, check);
  }, [check]);
  useEffect(() => {
    if (!problem) return;
    const timer = setInterval(check, 3000);
    return () => clearInterval(timer);
  }, [problem, check]);
  useEffect(() => {
    if ("serviceWorker" in navigator) void navigator.serviceWorker.register("/sw.js").catch(() => {});
  }, []);

  if (state === "ready") return <App />;
  return (
    <main className="mx-auto flex min-h-dvh max-w-sm flex-col justify-center gap-3 px-5 py-8">
      <h1 className="flex items-center gap-2 font-brand text-[20px] font-semibold text-muted-foreground">
        <Ward size={32} mood="watch" /> Ward
      </h1>
      {state === "pair" && <Pair onPaired={check} />}
      {state === "starting" && !problem && <p className="text-muted-foreground">Connecting to your Mac…</p>}
      {problem && (
        <p role="status" className="text-status-waiting-foreground">
          {problem}
        </p>
      )}
    </main>
  );
}

function Pair({ onPaired }: { onPaired: () => void }) {
  const [code, setCode] = useState(() => new URLSearchParams(location.hash.slice(1)).get("code") ?? "");
  const [error, setError] = useState<string>();
  const install = apple && !standalone;
  const name = /iPad/.test(navigator.userAgent) ? "iPad" : apple ? "iPhone" : /Android/.test(navigator.userAgent) ? "Android phone" : "Browser";
  return (
    <form
      className="flex flex-col gap-3"
      onSubmit={async (e) => {
        e.preventDefault();
        setError(undefined);
        const res = await fetch("/pair", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ code, name }) }).catch(() => undefined);
        if (!res?.ok) return setError((res && (await res.text())) || "Could not reach your Mac. Is it awake?");
        history.replaceState(null, "", "/");
        onPaired();
      }}
    >
      <h2 className="text-[15px] font-medium">Pair this phone</h2>
      {install && (
        <p className="text-muted-foreground">
          First tap Share, then Add to Home Screen. Open Ward from there and type the code: the Home Screen app is paired on its own, and only it can show alerts.
        </p>
      )}
      <label className="flex flex-col gap-1">
        Code from Ward on your Mac
        <input
          value={code}
          onChange={(e) => setCode(e.target.value)}
          autoComplete="one-time-code"
          autoCapitalize="characters"
          spellCheck={false}
          maxLength={9}
          required
          className="rounded-md border border-border bg-card px-3 font-mono tracking-wider text-foreground focus-visible:border-ring focus-visible:outline-none"
        />
      </label>
      <button type="submit" className="rounded-md bg-primary px-3 font-medium text-primary-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring">
        {install ? "Pair this browser instead" : "Pair this phone"}
      </button>
      {error && (
        <p role="alert" className="text-destructive">
          {error}
        </p>
      )}
    </form>
  );
}
