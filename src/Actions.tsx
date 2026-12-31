import { CornerDownLeft, LogOut, MessageSquare, RotateCcw, Shrink, Square } from "lucide-react";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { isFreeText, promptId, turnId, typeAt } from "../core/outbox.ts";
import { toSync } from "../core/sync.ts";
import type { Outgoing, Session } from "../core/types.ts";
import { needsConfirm } from "../core/suggest.ts";
import { cn } from "@/lib/utils";
import { useSessionServices } from "./Services.tsx";
import { PHONE } from "./phone/on.ts";

const demo = new URLSearchParams(location.search).has("demo");

/** Sends an action to the server. Resolves to an error message, or undefined when it worked. */
export async function act(key: string, body: object): Promise<string | undefined> {
  if (demo) return undefined;
  const res = await fetch(`/api/act?key=${encodeURIComponent(key)}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  }).catch(() => undefined);
  if (res?.ok) return undefined;
  return (res && (await res.text())) || "Could not reach the Ward server.";
}

/** The choices of the prompt on the session's screen, as buttons. A click picks that option in the terminal. */
export function MenuChoices({ session: s, draft = "", onError, onJump }: { session: Session; draft?: string; onError: (m: string) => void; onJump: () => void }) {
  const [writing, setWriting] = useState(!!draft); // your own words, in place of an option
  const [sending, setSending] = useState<number>();
  const menu = s.menu;
  // A new menu on screen clears the sent state.
  const shape = menu ? menu.options.map((o) => o.label).join("|") : "";
  useEffect(() => setSending(undefined), [shape]);
  if (!menu) return null;
  const at = typeAt(menu);
  const seen = promptId(s);
  const field = writing && at !== undefined && (
    <ReplyBox
      key={seen}
      session={s}
      draft={draft}
      label={menu.amend ? "Say what to do instead" : "Type your answer"}
      send={(text) => act(s.key, { action: "type", text, seen })}
      onError={onError}
      onClose={() => setWriting(false)}
    />
  );

  async function choose(index: number) {
    setSending(index);
    const error = await act(s.key, { action: "choose", index, seen: promptId(s) });
    if (error) {
      setSending(undefined);
      onError(error);
    }
  }

  return (
    <ol aria-label={menu.question ?? "Choices"} className="pointer-events-auto relative mt-2 flex flex-col gap-1">
      {menu.options.map((o, i) => {
        const free = isFreeText(o.label);
        const typed = free && i === at;
        if (typed && field) return <li key={o.label} className="-mt-1">{field}</li>;
        if (free && !typed && PHONE) return <li key={o.label} className="py-1 text-[12px] text-muted-foreground">For “{o.label}”, use the terminal on your Mac.</li>;
        return (
          <li key={`${i}-${o.label}`}>
            <button
              type="button"
              disabled={sending !== undefined}
              data-shortcut="option"
              data-label={o.label}
              onClick={() => (typed ? setWriting(true) : free ? onJump() : choose(i))}
              title={[o.label, o.detail].filter(Boolean).join("\n")}
              className={cn(
                "grid w-full min-w-0 grid-cols-[1.25rem_1fr] items-baseline gap-x-1 rounded-md border border-border bg-card px-2 py-1.5 text-left text-[12px] transition-[background-color,border-color] hover:border-foreground/25 hover:bg-foreground/[0.03] focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring disabled:cursor-default",
                sending === i && "border-ring",
                sending !== undefined && sending !== i && "text-subtle-foreground",
              )}
            >
              <span className="font-mono text-[12px] text-subtle-foreground tabular-nums">{i + 1}</span>
              <span className="min-w-0">
                <span className={cn("block text-foreground", PHONE ? "break-words" : "truncate")}>
                  {typed ? "Type an answer" : free ? "Answer in the terminal" : o.label}
                  {sending === i && <span className="text-subtle-foreground"> · sending…</span>}
                </span>
                {o.detail && !free && <span className={cn("block text-muted-foreground", PHONE ? "break-words" : "truncate")}>{o.detail}</span>}
              </span>
            </button>
          </li>
        );
      })}
      {menu.amend && at !== undefined && (
        <li className={cn(field && "-mt-1")}>
          {field || (
            <button
              type="button"
              disabled={sending !== undefined}
              data-shortcut="reply"
              onClick={() => setWriting(true)}
              title="Refuse this, and tell Claude what to do instead (r)"
              className="inline-flex h-6 items-center gap-1 rounded-md px-1.5 text-[12px] text-muted-foreground transition-[background-color,color] hover:bg-foreground/5 hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring"
            >
              <MessageSquare size={11} strokeWidth={2} aria-hidden />
              No, and say what to do instead
            </button>
          )}
        </li>
      )}
    </ol>
  );
}

/**
 * Your answer before it reaches the terminal: what it is, the seconds left, and
 * the buttons to undo it or send it at once. When it could not be sent, it says
 * why, and a message can go back to the reply field.
 */
export function OutgoingAnswer({ session: s, outgoing: out, now, onEdit, onError }: {
  session: Session;
  outgoing: Outgoing;
  now: number;
  onEdit: (text: string) => void;
  onError: (m: string) => void;
}) {
  const undo = useRef<HTMLButtonElement>(null);
  // The button you pressed is gone: keep the keyboard on this card.
  useEffect(() => {
    if (!demo && document.activeElement === document.body) undo.current?.focus({ preventScroll: true });
  }, []);
  const failed = out.state === "failed";
  const seconds = Math.min(5, Math.max(1, Math.ceil((out.until - now) / 1000)));

  async function send(action: "undo" | "sendNow") {
    const error = await act(s.key, { action, id: out.id });
    if (error) onError(error);
    else if (action === "undo" && (out.kind === "reply" || out.kind === "typed")) onEdit(out.text);
  }

  const button =
    "relative inline-flex h-7 shrink-0 items-center rounded-md border border-border bg-card px-2.5 text-[12px] transition-[background-color,color] hover:bg-foreground/5 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring";
  return (
    <div className="pointer-events-auto relative mt-2 rounded-md border border-border bg-card px-2.5 py-2">
      <p role="status" className="sr-only">
        {failed ? `Not sent. ${out.error}` : `Sending ${out.text} to ${s.title}. You can undo it.`}
      </p>
      <p aria-hidden title={out.text} className="flex min-w-0 gap-1.5 text-[12px] leading-[18px]">
        <span className={cn("min-w-0 font-medium text-foreground", PHONE ? "line-clamp-4 break-words" : "truncate")}>{out.text}</span>
        {!failed && (
          <span className="ml-auto shrink-0 text-muted-foreground tabular-nums">{out.state === "sending" ? "Sending…" : `Sending in ${seconds} s`}</span>
        )}
      </p>
      {failed && <p aria-hidden className="mt-0.5 text-[12px] leading-[18px] text-destructive">Not sent. {out.error}</p>}
      {out.state !== "sending" && (
        <div className="mt-2 flex items-center gap-1.5">
          <button
            ref={undo}
            type="button"
            data-shortcut="undo"
            onClick={() => send("undo")}
            title={failed ? undefined : "Take the answer back before it is sent (u)"}
            className={cn(button, "text-foreground")}
          >
            {!failed ? "Undo" : out.kind === "reply" || out.kind === "typed" ? "Edit the message" : "Dismiss"}
          </button>
          {!failed && (
            <button type="button" onClick={() => send("sendNow")} title="Send it without the wait" className={cn(button, "text-muted-foreground hover:text-foreground")}>
              Send now
            </button>
          )}
        </div>
      )}
    </div>
  );
}

/** The name of a button in a card's corner. A narrow card shows only the icon, so the title gets the room; a confirmation always shows in full. */
function CornerLabel({ full, children }: { full?: boolean; children: string }) {
  return <span className={cn(!full && !PHONE && "@max-[30rem]/card:sr-only")}>{children}</span>;
}

/** A small button that stops the session's turn, like pressing Esc. It asks once before it acts. */
export function StopButton({ session: s, onError }: { session: Session; onError: (m: string) => void }) {
  const [armed, setArmed] = useState(false);
  useEffect(() => {
    if (!armed) return;
    const t = setTimeout(() => setArmed(false), 3000);
    return () => clearTimeout(t);
  }, [armed]);

  async function click() {
    if (!armed) return setArmed(true);
    setArmed(false);
    const error = await act(s.key, { action: "stop" });
    if (error) onError(error);
  }

  return (
    <button
      type="button"
      onClick={click}
      data-shortcut="stop"
      data-armed={armed}
      title="Stop this turn, like pressing Esc in the terminal (.)"
      className={cn(
        "pointer-events-auto relative inline-flex h-6 shrink-0 items-center gap-1 rounded-md border px-1.5 text-[12px] transition-[background-color,color] focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring",
        armed ? "border-destructive/40 bg-destructive/10 text-destructive" : "border-border text-muted-foreground hover:bg-foreground/5 hover:text-foreground",
      )}
    >
      <Square size={10} strokeWidth={2.5} aria-hidden />
      <CornerLabel full={armed}>{armed ? "Confirm stop" : "Stop"}</CornerLabel>
    </button>
  );
}

/**
 * Ends an idle session when its work is done: runs /exit, stops its background
 * tasks and the services it started, and the card goes once the session ends.
 * Two clicks, like Stop. The tooltip names what it stops and what stays: files
 * not committed or pushed.
 */
export function CloseButton({ session: s, onError }: { session: Session; onError: (m: string) => void }) {
  const [state, setState] = useState<"idle" | "armed" | "closing">("idle");
  const services = useSessionServices(s.key);
  useEffect(() => {
    if (state !== "armed") return;
    const t = setTimeout(() => setState("idle"), 3000);
    return () => clearTimeout(t);
  }, [state]);

  async function click() {
    if (state === "closing") return;
    if (state === "idle") return setState("armed");
    setState("closing");
    const error = await act(s.key, { action: "close" });
    if (error) {
      setState("idle");
      onError(error);
    }
  }

  const { uncommitted, ahead } = toSync(s.files);
  const stops = services.map((v) => `${v.name}${v.ports[0] ? ` :${v.ports[0]}` : ""}`);
  const stays = [
    uncommitted.length > 0 && `${uncommitted.length} uncommitted ${uncommitted.length === 1 ? "file" : "files"}`,
    ahead > 0 && `${ahead} unpushed ${ahead === 1 ? "commit" : "commits"}`,
  ].filter(Boolean);
  const title = [
    "Close this agent: run /exit, which also stops its background tasks. The tab stays open at its shell. To open it again, use Resume in Standup.",
    stops.length > 0 && `Stops the ${stops.length === 1 ? "service" : "services"} it started: ${stops.join(", ")}.`,
    stays.length > 0 && `Stays as it is: ${stays.join("; ")}.`,
  ]
    .filter(Boolean)
    .join("\n\n");

  return (
    <button
      type="button"
      onClick={click}
      data-armed={state === "armed"}
      aria-label={state === "armed" ? `Confirm: close ${s.title}` : `Close ${s.title}`}
      title={title}
      className={cn(
        "pointer-events-auto relative inline-flex h-6 shrink-0 items-center gap-1 rounded-md border px-1.5 text-[12px] transition-[background-color,color] focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring",
        state === "armed" ? "border-destructive/40 bg-destructive/10 text-destructive" : "border-border text-muted-foreground hover:bg-foreground/5 hover:text-foreground",
      )}
    >
      <LogOut size={11} strokeWidth={2} aria-hidden />
      <CornerLabel full={state !== "idle"}>{state === "armed" ? "Confirm close" : state === "closing" ? "Closing…" : "Close"}</CornerLabel>
    </button>
  );
}

/** Sets Claude's question aside: the session is idle again until its next reply. */
export function NotNowButton({ session: s, className, onError }: { session: Session; className?: string; onError: (m: string) => void }) {
  return (
    <button
      type="button"
      onClick={async () => {
        const error = await act(s.key, { action: "notNow", seen: turnId(s) });
        if (error) onError(error);
      }}
      title="Set this question aside. The agent no longer counts as one that needs you, until Claude's next reply."
      className={cn("pointer-events-auto relative inline-flex h-6 shrink-0 items-center rounded-md border border-border px-1.5 text-[12px] text-muted-foreground transition-[background-color,color] hover:bg-foreground/5 hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring", className)}
    >
      Not now
    </button>
  );
}

/** A field to send the next message to an idle session, or with `send`, your own words to an open prompt. */
export function ReplyBox({ session: s, draft = "", label = "Reply", send: deliver, onError, onClose }: { session: Session; draft?: string; label?: string; send?: (text: string) => Promise<string | undefined>; onError: (m: string) => void; onClose: () => void }) {
  const [text, setText] = useState(draft);
  const [sending, setSending] = useState(false);
  const input = useRef<HTMLTextAreaElement>(null);
  useEffect(() => input.current?.focus(), []);

  async function send(e?: FormEvent) {
    e?.preventDefault();
    if (!text.trim() || sending) return;
    setSending(true);
    const error = await (deliver?.(text) ?? act(s.key, { action: "answer", kind: "reply", text, seen: turnId(s) }));
    setSending(false);
    if (error) onError(error);
    else {
      setText("");
      onClose();
    }
  }

  return (
    <form onSubmit={send} className="pointer-events-auto relative mt-2 flex items-end gap-1.5">
      <label className="sr-only" htmlFor={`reply-${s.key}`}>
        {label}: {s.title}
      </label>
      <textarea
        ref={input}
        id={`reply-${s.key}`}
        rows={1}
        value={text}
        disabled={sending}
        aria-label={`${label}: ${s.title}`}
        placeholder={PHONE ? `${label}…` : `${label}… (Esc to close)`}
        onChange={(e) => {
          setText(e.target.value);
          const el = e.target;
          el.style.height = "auto";
          el.style.height = `${Math.min(el.scrollHeight, 120)}px`;
        }}
        onKeyDown={(e) => {
          if (!PHONE && e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) void send(e);
          if (e.key === "Escape") onClose();
        }}
        className="min-h-7 min-w-0 flex-1 resize-none rounded-md border border-border bg-card px-2 py-[5px] text-[12px] leading-4 text-foreground placeholder:text-subtle-foreground focus-visible:border-ring focus-visible:outline-none disabled:text-subtle-foreground"
      />
      <button
        type="submit"
        disabled={!text.trim() || sending}
        aria-label="Send"
        title="Send (Enter). Shift+Enter adds a line."
        className="grid size-7 shrink-0 place-items-center rounded-md border border-border bg-card text-muted-foreground transition-[background-color,color] hover:bg-foreground/5 hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring disabled:text-subtle-foreground disabled:hover:bg-card"
      >
        <CornerDownLeft size={13} strokeWidth={2} aria-hidden />
      </button>
    </form>
  );
}

/** A small button that opens the reply field. */
export function ReplyButton({ full, onClick }: { full?: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      data-shortcut="reply"
      title="Write a reply to this agent (r)"
      className="pointer-events-auto relative inline-flex h-6 shrink-0 items-center gap-1 rounded-md border px-1.5 text-[12px] border-border text-muted-foreground transition-[background-color,color] hover:bg-foreground/5 hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring"
    >
      <MessageSquare size={11} strokeWidth={2} aria-hidden />
      <CornerLabel full={full}>Reply</CornerLabel>
    </button>
  );
}

/** Opens an ended session again, with its whole conversation, in a new iTerm tab. */
export function ResumeButton({ sessionId, title, onError }: { sessionId: string; title: string; onError: (m: string) => void }) {
  const [state, setState] = useState<"idle" | "opening" | "opened">("idle");
  async function click() {
    if (state !== "idle") return;
    setState("opening");
    const res = demo
      ? undefined
      : await fetch("/api/resume", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ sessionId }) }).catch(() => undefined);
    if (demo || res?.ok) return setState("opened");
    setState("idle");
    onError((res && (await res.text())) || "Could not reach the Ward server.");
  }
  return (
    <button
      type="button"
      onClick={click}
      aria-label={state === "idle" ? `Resume ${title}` : undefined}
      title="Open this agent again, with its conversation, in a new iTerm tab"
      className="pointer-events-auto relative inline-flex h-6 shrink-0 items-center gap-1 rounded-md border border-border px-1.5 text-[12px] text-muted-foreground transition-[background-color,color] hover:bg-foreground/5 hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring"
    >
      <RotateCcw size={11} strokeWidth={2} aria-hidden />
      <CornerLabel full={state !== "idle"}>{state === "idle" ? "Resume" : state === "opening" ? "Opening…" : "Opened in iTerm"}</CornerLabel>
    </button>
  );
}

/** Runs /compact in an idle session whose context is nearly full. */
export function CompactButton({ session: s, onError }: { session: Session; onError: (m: string) => void }) {
  const [sending, setSending] = useState(false);
  return (
    <button
      type="button"
      disabled={sending}
      onClick={async () => {
        setSending(true);
        const error = await act(s.key, { action: "compact" });
        setSending(false);
        if (error) onError(error);
      }}
      title="Run /compact: Claude Code summarises the conversation to free context"
      className="pointer-events-auto relative inline-flex h-6 shrink-0 items-center gap-1 rounded-md border px-1.5 text-[12px] border-status-waiting/40 text-status-waiting-foreground transition-[background-color] hover:bg-status-waiting/10 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring disabled:text-subtle-foreground"
    >
      <Shrink size={11} strokeWidth={2} aria-hidden />
      <CornerLabel full={sending}>{sending ? "Compacting…" : "Compact"}</CornerLabel>
    </button>
  );
}

/**
 * The next step Claude asked you to approve: a short summary of what accepting
 * will do (made by Haiku), Claude's own question, and a quick Ok. The
 * summary opens the session's pane, to read the full reply.
 */
export function Suggestion({
  session: s,
  replying,
  onReply,
  onJump,
  onError,
}: {
  session: Session;
  replying: boolean;
  onReply: () => void;
  onJump: () => void;
  onError: (m: string) => void;
}) {
  const [armed, setArmed] = useState(false);
  const [sending, setSending] = useState(false);
  // A new reply is a new question: what you confirm is what you saw.
  const turn = turnId(s);
  useEffect(() => {
    setArmed(false);
  }, [turn]);
  useEffect(() => {
    if (!armed) return;
    const t = setTimeout(() => setArmed(false), 4000);
    return () => clearTimeout(t);
  }, [armed]);
  if (!s.suggestion) return null;
  const proposal = typeof s.proposal === "object" ? s.proposal : undefined;

  const confirm = needsConfirm(s.suggestion, proposal);
  const label = proposal?.action ?? "Ok";

  async function accept() {
    if (confirm && !armed) return setArmed(true);
    setArmed(false);
    setSending(true);
    const error = await act(s.key, { action: "answer", kind: "ok", text: "yes", seen: turnId(s) });
    setSending(false);
    if (error) onError(error);
  }

  return (
    <div className="pointer-events-auto relative mt-2 rounded-md border border-border bg-card px-2.5 py-2">
      <button
        type="button"
        disabled={PHONE}
        onClick={onJump}
        title={`Claude asks: ${s.suggestion}\n\nClick to open in ${s.terminal} and read the full reply`}
        className="group block w-full rounded-sm text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
      >
        {proposal ? (
          <>
            <span className="block text-[12px] leading-[18px] font-medium text-foreground transition-[color] group-hover:text-primary">
              {proposal.title}
            </span>
            {proposal.steps.length > 0 && (
              <ul className="mt-1 flex flex-col gap-0.5">
                {proposal.steps.map((step, i) => (
                  <li key={i} className="flex gap-1.5 text-[12px] leading-[18px] text-muted-foreground">
                    <span aria-hidden className="mt-[7px] size-1 shrink-0 rounded-full bg-current opacity-70" />
                    <span className="min-w-0">{step}</span>
                  </li>
                ))}
              </ul>
            )}
            <span className={cn("mt-1.5 block text-[12px] text-subtle-foreground", PHONE ? "break-words" : "truncate")}>Claude asks: {s.suggestion}</span>
          </>
        ) : (
          <>
            <span className={cn("text-[12px] leading-[18px] text-foreground transition-[color] group-hover:text-primary", !PHONE && "line-clamp-2")}>
              {s.suggestion}
            </span>
            {s.proposal === "pending" && <span className="mt-1 block text-[12px] text-subtle-foreground">Summarising what this will do…</span>}
          </>
        )}
      </button>
      <div className="mt-2 flex flex-wrap items-center gap-1.5">
        <button
          type="button"
          disabled={sending}
          onClick={accept}
          data-shortcut="ok"
          data-confirm={confirm}
          data-armed={armed}
          title='Replies "yes": Claude goes ahead with the suggested next step (a)'
          className={cn(
            "inline-flex h-7 items-center rounded-md border px-2.5 text-[12px] font-medium transition-[background-color,color] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring",
            armed ? "border-destructive/40 bg-destructive/10 text-destructive" : "border-transparent bg-primary text-primary-foreground hover:bg-primary/90 disabled:bg-primary/60",
          )}
        >
          {sending ? "Sending…" : armed ? `Confirm: ${label[0]!.toLowerCase()}${label.slice(1)}` : label}
        </button>
        {!replying && (
          <button
            type="button"
            onClick={onReply}
            data-shortcut="reply"
            title="Write a reply instead (r)"
            className="inline-flex h-7 items-center rounded-md border border-border px-2.5 text-[12px] text-muted-foreground transition-[background-color,color] hover:bg-foreground/5 hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
          >
            Reply
          </button>
        )}
        {s.asks && <NotNowButton session={s} className="h-7 px-2.5" onError={onError} />}
      </div>
    </div>
  );
}
