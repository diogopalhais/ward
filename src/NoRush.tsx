import { useState } from "react";
import type { Question, Session } from "../core/types.ts";
import { cn } from "@/lib/utils";
import { act } from "./Actions.tsx";
import { duration } from "./format.ts";

const button =
  "inline-flex min-h-7 items-center rounded-md border border-border bg-card px-2.5 py-1 text-left text-[12px] text-foreground transition-[background-color,color] hover:bg-foreground/5 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring";
const quiet = cn(button, "border-transparent bg-transparent text-muted-foreground hover:text-foreground");

/** Questions that can wait, oldest first. They make no sound and turn nothing orange. */
export function NoRush({ items, now }: { items: { question: Question; session: Session }[]; now: number }) {
  if (!items.length) {
    return <p className="pl-1 text-[12px] text-subtle-foreground">Questions that can wait show here. Claude asks them with the Ward tool and continues its work.</p>;
  }
  return (
    <ul className="flex flex-col gap-4 py-1 pl-1">
      {items.map(({ question, session }) => (
        <Item key={question.id} question={question} session={session} now={now} />
      ))}
    </ul>
  );
}

function Item({ question: q, session: s, now }: { question: Question; session: Session; now: number }) {
  const [text, setText] = useState(q.answer ?? "");
  const [error, setError] = useState<string>();
  // Ward types into iTerm and Rex panes only, and an ended session takes no answer.
  const reachable = s.state !== "ended" && s.kind !== "bg" && s.terminal !== "other";

  const run = async (action: string, body: object = {}) => setError(await act(s.key, { action, id: q.id, ...body }));

  async function answer(value: string) {
    if (!value.trim()) return setError("Write an answer first.");
    setText(value);
    if (reachable) return run("answerQuestion", { text: value });
    try {
      await navigator.clipboard.writeText(`You asked: ${q.title}\nMy answer: ${value}`);
    } catch {
      return setError("Could not copy the answer. Select the text and copy it.");
    }
    await run("dismissQuestion");
  }

  return (
    <li className="min-w-0 text-[12px] leading-[18px]">
      <p className="font-medium break-words text-foreground">{q.title}</p>
      {q.detail && <p className="mt-0.5 break-words text-muted-foreground">{q.detail}</p>}
      <p title={`${s.projectName} · ${s.title}`} className="mt-0.5 truncate font-mono text-[11px] text-subtle-foreground tabular-nums">
        {duration(now - q.time)} ago · {s.projectName} · {s.title}
        {s.state === "ended" && " · ended"}
      </p>
      {q.queued ? (
        <div className="mt-1.5">
          <p className="break-words text-foreground">
            <span className="text-muted-foreground">Your answer:</span> {q.answer}
          </p>
          <p className="text-muted-foreground">
            {s.outgoing?.kind === "question"
              ? "Sending it now. You can undo it on the session's card."
              : q.blocked
                ? "The session is idle, but its input has text in it. Ward waits, so it does not mix with what you type."
                : "Ward sends it when the session is next idle."}
          </p>
          <div className="mt-1.5 flex flex-wrap gap-1.5">
            <button type="button" className={button} onClick={() => run("reopenQuestion")}>
              Take back
            </button>
            {q.blocked && !s.outgoing && (
              <button type="button" className={button} onClick={() => run("answerQuestion", { text: q.answer, force: true })}>
                Send anyway
              </button>
            )}
          </div>
        </div>
      ) : (
        <form
          className="mt-1.5 flex flex-col gap-1.5"
          onSubmit={(e) => {
            e.preventDefault();
            void answer(text);
          }}
        >
          {q.choices && (
            <div className="flex flex-wrap gap-1.5">
              {q.choices.map((c) => (
                <button key={c} type="button" className={button} onClick={() => answer(c)}>
                  <span className="min-w-0 break-words">{c}</span>
                </button>
              ))}
            </div>
          )}
          <label className="text-muted-foreground" htmlFor={`q-${q.id}`}>
            {q.choices ? "Or write your own answer" : "Your answer"}
          </label>
          <div className="flex flex-wrap items-center gap-1.5">
            <input
              id={`q-${q.id}`}
              value={text}
              onChange={(e) => setText(e.target.value)}
              className="h-7 min-w-32 flex-1 rounded-md border border-border bg-card px-2 text-[12px] text-foreground focus-visible:border-ring focus-visible:outline-none"
            />
            <button type="submit" className={button}>
              {reachable ? "Answer" : "Copy answer"}
            </button>
            <button type="button" className={quiet} onClick={() => run("dismissQuestion")}>
              Dismiss
            </button>
          </div>
          {!reachable && <p className="text-subtle-foreground">Ward cannot send to this session. Copy the answer and paste it where you continue.</p>}
        </form>
      )}
      {error && (
        <p role="alert" className="mt-1 text-destructive">
          {error}
        </p>
      )}
    </li>
  );
}
