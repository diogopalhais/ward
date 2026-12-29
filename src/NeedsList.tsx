import { useState } from "react";
import { askedText, needing } from "../core/needs.ts";
import type { Session } from "../core/types.ts";
import { Creature } from "@/components/creature/creature";
import { duration } from "./format.ts";
import { reveal } from "./reveal.ts";

const WAIT_LABEL: Record<NonNullable<Session["waiting"]>["kind"], string> = {
  question: "question",
  plan: "plan",
  permission: "permission",
  job: "needs you",
};
export const waitLabel = (s: Session) => (s.waiting ? WAIT_LABEL[s.waiting.kind] : s.asks ? "asks" : "waiting");

const SHOW = 5;

/**
 * Every session that needs you, above the projects, prompts first, then the longest wait. The
 * projects keep their order, so this is where to look first: a click shows the
 * session's card, where you answer.
 */
export function NeedsList({ sessions, now }: { sessions: Session[]; now: number }) {
  const [all, setAll] = useState(false);
  const waiting = needing(sessions);
  if (!waiting.length) return null;
  const shown = all ? waiting : waiting.slice(0, SHOW);
  return (
    <section aria-labelledby="needs-you" className="@container mt-3 min-w-0 rounded-2xl border border-status-waiting/60 bg-card p-1.5">
      <h2 id="needs-you" className="px-2 pt-0.5 pb-1 text-[12px] font-medium text-status-waiting-foreground">
        Needs you <span className="font-mono font-normal tabular-nums">{waiting.length}</span>
      </h2>
      <ul>
        {shown.map((s) => {
          const text = askedText(s);
          return (
            <li key={s.key}>
              <button
                type="button"
                onClick={() => reveal(s.key)}
                title={`${s.title} · ${s.projectName}\n\n${text ?? ""}`}
                className="grid w-full min-w-0 grid-cols-[auto_minmax(0,1fr)_auto] items-baseline gap-x-2 rounded-lg px-2 py-1.5 text-left text-[12px] leading-[18px] transition-[background-color] hover:bg-status-waiting/10 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring @[40rem]:grid-cols-[auto_minmax(0,16rem)_minmax(0,1fr)_auto]"
              >
                <span className="self-center">
                  <Creature hash={s.key} pose="waiting" size={14} still />
                </span>
                <span className="truncate font-medium text-foreground">{s.title}</span>
                <span className="col-start-3 font-mono text-status-waiting-foreground tabular-nums @[40rem]:col-start-4 @[40rem]:row-start-1">{duration(now - s.stateSince)}</span>
                <span className="col-span-2 col-start-2 truncate text-muted-foreground @[40rem]:col-span-1 @[40rem]:col-start-3 @[40rem]:row-start-1">
                  <span className="text-status-waiting-foreground">{waitLabel(s)}</span> {text}
                </span>
              </button>
            </li>
          );
        })}
      </ul>
      {waiting.length > SHOW && (
        <button
          type="button"
          aria-expanded={all}
          onClick={() => setAll(!all)}
          className="mt-0.5 h-6 rounded-md px-2 text-[12px] text-muted-foreground transition-[background-color,color] hover:bg-status-waiting/10 hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring"
        >
          {all ? "Show fewer" : `Show ${waiting.length - SHOW} more`}
        </button>
      )}
    </section>
  );
}
