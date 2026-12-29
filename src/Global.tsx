import { CalendarCheck, CalendarClock, ChevronRight, CircleHelp, DollarSign, Hourglass, Lightbulb, Puzzle, Server, SlidersHorizontal, type LucideIcon } from "lucide-react";
import type { ReactNode } from "react";
import { totalLines } from "../core/lines.ts";
import { type ShownState, shownState } from "../core/needs.ts";
import type { Cron, Report, Session, Snapshot } from "../core/types.ts";
import { Donut, Gauge, IconRing } from "@/components/gauge/gauge";
import { cn } from "@/lib/utils";
import { count, duration, money, time } from "./format.ts";
import { useOpen } from "./Progress.tsx";
import { SearchButton } from "./Search.tsx";
import { usePrRefresh } from "./Prs.tsx";
import { useStored } from "./useStored.ts";
import { NoRush } from "./NoRush.tsx";
import { PHONE } from "./phone/on.ts";
import { Services } from "./Services.tsx";
import { StandupPanel, useStandup } from "./Standup.tsx";
import { Setup, Skills, useSetup } from "./Setup.tsx";

const PARTS = ["none", "norush", "standup", "insights", "scheduled", "services", "setup", "skills"] as const;
type Part = (typeof PARTS)[number];

/** Everything that is not about one session or project: totals, insights and scheduled prompts. */
export function GlobalArea({ snapshot, now, demo, searching, onSearch }: { snapshot: Snapshot; now: number; demo: boolean; searching: boolean; onSearch: () => void }) {
  const [totals, setTotals] = useOpen("ward.fold.totals", false);
  const [open, setOpen] = useStored<Part>("ward.global.open", "none", PARTS);
  const { sessions } = snapshot;
  usePrRefresh(demo);
  const setup = useSetup(demo || PHONE);
  const standup = useStandup(demo, open === "standup");

  const insights = sessions
    .flatMap((s) => (s.reports ?? []).filter((r) => r.kind === "insight").map((r) => ({ report: r, session: s })))
    .sort((a, b) => b.report.time - a.report.time);
  const crons = sessions.filter((s) => s.state !== "ended").flatMap((s) => (s.crons ?? []).map((cron) => ({ cron, session: s })));

  const questions = sessions
    .flatMap((s) => (s.questions ?? []).map((question) => ({ question, session: s })))
    .sort((a, b) => a.question.time - b.question.time);

  const toggle = (p: Part) => setOpen(open === p ? "none" : p);

  return (
    <section aria-label="Totals and shared items" className={cn("border-b border-border px-4 pb-1.5", PHONE ? "pt-3" : "pt-1.5")}>
      {PHONE && <Totals snapshot={snapshot} now={now} />}
      {/* One row in a wide window: the totals, then the panels. */}
      <div className={cn("-mx-1.5 flex flex-wrap items-center justify-between gap-x-4", PHONE && "mt-3")}>
      {!PHONE && (
        <div className="flex min-w-0 grow items-center gap-1 min-[64rem]:grow-0">
          <TotalsLine snapshot={snapshot} now={now} open={totals} onToggle={() => setTotals(!totals)} />
          <SearchButton open={searching} onToggle={onSearch} />
        </div>
      )}
      <div role="group" aria-label="Show" className="flex flex-wrap gap-x-0.5">
        <PartButton
          icon={CircleHelp}
          label="No rush"
          n={questions.length}
          title="Questions that can wait: Claude asked them and continued. Your answer goes to the session when it is next idle."
          open={open === "norush"}
          onClick={() => toggle("norush")}
        />
        <PartButton
          icon={CalendarCheck}
          label="Standup"
          n={standup.data?.projects.reduce((n, p) => n + p.shipped.length, 0) ?? 0}
          title="The last two days: what shipped, what is open and what each session worked on. The number counts what shipped."
          open={open === "standup"}
          onClick={() => toggle("standup")}
        />
        <PartButton icon={Lightbulb} label="Insights" n={insights.length} open={open === "insights"} onClick={() => toggle("insights")} />
        <PartButton icon={CalendarClock} label="Scheduled" n={crons.length} open={open === "scheduled"} onClick={() => toggle("scheduled")} />
        <PartButton
          icon={Server}
          label="Services"
          n={snapshot.services.length}
          title="Dev servers and other processes that listen on a port, with who started them and how"
          open={open === "services"}
          onClick={() => toggle("services")}
        />
        {/* These open files on the Mac. */}
        {!PHONE && <><PartButton
          icon={SlidersHorizontal}
          label="Setup"
          n={setup?.groups.reduce((n, g) => n + g.files.length, 0) ?? 0}
          title="CLAUDE.md, settings, MCP servers and memory that shape every run"
          open={open === "setup"}
          onClick={() => toggle("setup")}
        />
        <PartButton
          icon={Puzzle}
          label="Skills"
          n={new Set(setup?.skills.map((s) => s.name)).size}
          title="Skills and commands, with 30 days of usage"
          open={open === "skills"}
          onClick={() => toggle("skills")}
        /></>}
      </div>
      </div>
      {totals && !PHONE && (
        <div id="totals" className="pt-2 pb-2.5">
          <Totals snapshot={snapshot} now={now} />
        </div>
      )}
      {/* Rows reach 6px past the text on each side for their hover background, so the
          panel pads 6px on each side to hold them, and never scrolls sideways: text that
          does not fit ends in an ellipsis. */}
      {open !== "none" && (
        <div id="global-part" className="-mx-1.5 mt-1.5 max-h-[min(60vh,36rem)] overflow-x-hidden overflow-y-auto overscroll-contain px-1.5 pb-1">
          {open === "norush" && <NoRush items={questions} now={now} />}
          {open === "standup" && <StandupPanel {...standup} sessions={sessions} now={now} />}
          {open === "insights" && <Insights items={insights} />}
          {open === "scheduled" && <Scheduled items={crons} now={now} />}
          {open === "services" && <Services items={snapshot.services} now={now} />}
          {open === "setup" && <Setup data={setup} now={now} />}
          {open === "skills" && <Skills data={setup} now={now} />}
        </div>
      )}
    </section>
  );
}

/** The totals as one line, the plan limits before the counts that can wait, so a narrow window cuts those. */
function TotalsLine({ snapshot, now, open, onToggle }: { snapshot: Snapshot; now: number; open: boolean; onToggle: () => void }) {
  const { sessions, limits } = snapshot;
  const cost = sessions.reduce((n, s) => n + (s.cost ?? 0), 0);
  const { added, removed } = totalLines(sessions);
  const limit = (label: string, l?: { percent: number; resetsAt: number }) =>
    l && { text: `${label} ${Math.round(l.percent)}%`, warn: l.percent >= 80, title: `${label} limit: ${Math.round(l.percent)}% used, resets ${resetsAt(l.resetsAt, now)}` };
  const parts = [
    { text: `${count(sessions.length)} ${sessions.length === 1 ? "session" : "sessions"}`, warn: false, title: "" },
    limit("5-hour", limits?.fiveHour),
    limit("Week", limits?.week),
    cost > 0 && { text: money(cost), warn: false, title: "Estimated by Claude Code at list price" },
    (added > 0 || removed > 0) && { text: `+${count(added)} −${count(removed)}`, warn: false, title: "Lines added and removed, as git counts them" },
  ].filter((p) => !!p);
  return (
    <button
      type="button"
      aria-expanded={open}
      aria-controls="totals"
      title={["Totals", ...parts.map((p) => p.title || p.text)].join("\n")}
      onClick={onToggle}
      className="flex h-7 min-w-0 flex-1 items-center gap-1.5 rounded-md px-1.5 text-left text-[12px] text-muted-foreground tabular-nums transition-[background-color,color] hover:bg-foreground/5 hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring"
    >
      <ChevronRight size={12} strokeWidth={2} aria-hidden className={cn("shrink-0 transition-transform motion-reduce:transition-none", open && "rotate-90")} />
      <span className="truncate">
        {parts.map((p, i) => (
          <span key={i}>
            {i > 0 && " · "}
            <span className={cn(p.warn && "font-medium text-status-waiting-foreground")}>{p.text}</span>
          </span>
        ))}
      </span>
    </button>
  );
}

/** The order and colour of each state in the sessions donut, the same as the status badges. */
const STATES: { state: ShownState | "other"; label: string; color: string }[] = [
  { state: "waiting", label: "waiting", color: "var(--status-waiting)" },
  { state: "asks", label: "asking", color: "color-mix(in oklch, var(--status-waiting) 65%, transparent)" },
  { state: "working", label: "working", color: "var(--status-working)" },
  { state: "idle", label: "idle", color: "var(--status-idle)" },
  { state: "background", label: "background", color: "color-mix(in oklch, var(--subtle-foreground) 60%, transparent)" },
  { state: "other", label: "ended", color: "color-mix(in oklch, var(--subtle-foreground) 30%, transparent)" },
];

/*
 * Totals: three groups side by side (Sessions, Output, Plan usage), each a
 * short column of tiles with its name running up its left side. Every tile is a round graphic, a label and a value,
 * so the tiles line up across the groups. Below 32rem, Sessions and Output
 * share a row and Plan usage takes the next one whole; in a wide window each
 * group's tiles sit side by side.
 */
function Totals({ snapshot, now }: { snapshot: Snapshot; now: number }) {
  const { sessions, limits } = snapshot;
  const sum = (f: (s: Session) => number | undefined) => sessions.reduce((n, s) => n + (f(s) ?? 0), 0);
  const cost = sum((s) => s.cost);
  const { added, removed } = totalLines(sessions);
  const waited = sum((s) => s.waits.reduce((n, w) => n + ((w.until ?? now) - w.since), 0));

  const byState = STATES.map((st) => ({
    ...st,
    n: sessions.filter((s) => (st.state === "other" ? s.state === "ended" || s.state === "unknown" : shownState(s) === st.state)).length,
  })).filter((st) => st.n > 0);
  const states = byState.map((st) => `${st.n} ${st.label}`);
  const first = byState[0]?.state;
  const urgent = first === "waiting" || first === "asks";

  return (
    <div className="grid grid-cols-2 gap-x-5 gap-y-4 min-[32rem]:grid-cols-3">
      <Group title="Sessions">
        <Tile
          graphic={
            <Donut parts={byState.map((st) => ({ key: st.state, value: st.n, color: st.color }))}>
              <span className="relative text-[12px] font-medium text-foreground tabular-nums">{sessions.length}</span>
            </Donut>
          }
          label={`${count(sessions.length)} ${sessions.length === 1 ? "session" : "sessions"}`}
          title={`The sessions shown, live and ended today: ${states.join(", ") || "none"}`}
          wrap
          value={
            states.length ? (
              // Every state's count, the first (waiting, when any) in its colour: the header's sentence leaves the counts to this tile.
              <>
                <span className={cn(urgent && "text-status-waiting-foreground")}>{states[0]}</span>
                {states.length > 1 && <span className="font-normal text-muted-foreground"> · {states.slice(1).join(" · ")}</span>}
              </>
            ) : (
              "none"
            )
          }
        />
        <Tile
          graphic={
            <IconRing>
              <Hourglass size={13} strokeWidth={2} />
            </IconRing>
          }
          label="Waited on you"
          title="Time sessions spent waiting on you today"
          value={waited > 0 ? duration(waited) : "–"}
        />
      </Group>

      <Group title="Output">
        <Tile
          graphic={
            <IconRing>
              <DollarSign size={13} strokeWidth={2} />
            </IconRing>
          }
          label="Cost"
          title="Estimated by Claude Code at list price"
          value={cost > 0 ? money(cost) : "–"}
        />
        <Tile
          graphic={
            <Donut
              parts={[
                { key: "added", value: added, color: "var(--status-working)" },
                { key: "removed", value: removed, color: "var(--destructive)" },
              ]}
            />
          }
          label="Lines"
          title={`${count(added)} lines added and ${count(removed)} removed by these sessions, as git counts them`}
          value={
            added || removed ? (
              <>
                +{count(added)} <span className="text-subtle-foreground">−{count(removed)}</span>
              </>
            ) : (
              "–"
            )
          }
        />
      </Group>

      {(limits?.fiveHour || limits?.week) && (
        <Group title="Plan usage" className="col-span-2 min-[32rem]:col-span-1">
          {limits?.fiveHour && <Limit label="5-hour" limit={limits.fiveHour} now={now} />}
          {limits?.week && <Limit label="Weekly" limit={limits.week} now={now} />}
        </Group>
      )}
    </div>
  );
}

function Group({ title, className, children }: { title: string; className?: string; children: ReactNode }) {
  return (
    // The group's name runs up its left side, read bottom to top like a spine label, so the tiles start at the top.
    <section aria-label={title} className={cn("flex min-w-0 gap-2.5", className)}>
      <h3 className="shrink-0 rotate-180 self-center text-[12px] leading-4 font-medium whitespace-nowrap text-muted-foreground [writing-mode:vertical-rl]">
        {title}
      </h3>
      <div className="grid min-w-0 flex-1 grid-cols-[repeat(auto-fit,minmax(min(100%,9.5rem),1fr))] items-center gap-x-4 gap-y-2.5">{children}</div>
    </section>
  );
}

function Tile(props: { graphic: ReactNode; label: ReactNode; value: ReactNode; title?: string; wrap?: boolean }) {
  const { graphic, label, value, title, wrap } = props;
  return (
    <div title={title} className="flex min-w-0 items-center gap-2.5">
      {graphic}
      <div className="flex min-w-0 flex-col">
        <span className="truncate text-[12px] leading-4 text-subtle-foreground">{label}</span>
        <span className={cn("text-[13px] leading-[18px] font-medium text-foreground tabular-nums", wrap ? "line-clamp-2" : "truncate")}>{value}</span>
      </div>
    </div>
  );
}

const weekday = new Intl.DateTimeFormat("en-GB", { weekday: "short", hour: "2-digit", minute: "2-digit" });

/** When a limit resets: the time today, else the day and time. */
function resetsAt(at: number, now: number) {
  return at - now < 20 * 60 * 60_000 ? time(at) : weekday.format(at).replace(",", "");
}

/** A plan limit: the gauge, then its name and when it resets. */
function Limit(props: { label: string; limit: { percent: number; resetsAt: number }; now: number }) {
  const { label, limit, now } = props;
  const high = limit.percent >= 80;
  const percent = Math.round(limit.percent);
  return (
    <Tile
      graphic={<Gauge percent={limit.percent} />}
      title={`${label} limit: ${percent}% used${high ? ", near the limit" : ""}. Resets ${resetsAt(limit.resetsAt, now)}, in ${duration(limit.resetsAt - now)}.`}
      label={
        <>
          {label}
          <span className="sr-only"> limit, {percent}% used</span>
          {high && <span className="font-medium text-status-waiting-foreground"> · near limit</span>}
        </>
      }
      value={<span className="font-normal text-muted-foreground">resets in {duration(limit.resetsAt - now)}</span>}
    />
  );
}

function PartButton(props: {
  icon: LucideIcon;
  label: string;
  n: number;
  open: boolean;
  strong?: boolean;
  title?: string;
  onClick: () => void;
}) {
  const { icon: Icon, label, n, open, strong, title, onClick } = props;
  return (
    <button
      type="button"
      aria-expanded={open}
      aria-controls="global-part"
      title={title}
      onClick={onClick}
      className={cn(
        "inline-flex h-7 items-center gap-1.5 rounded-md px-1.5 text-[12px] transition-[background-color,color] hover:bg-foreground/5 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring",
        open ? "bg-foreground/[0.07] text-foreground" : "text-muted-foreground hover:text-foreground",
      )}
    >
      <Icon size={13} strokeWidth={2} aria-hidden />
      {label}
      <span className={cn("font-mono text-[12px] tabular-nums", strong ? "text-status-waiting-foreground" : "text-subtle-foreground")}>{n > 0 && n}</span>
    </button>
  );
}

function Insights({ items }: { items: { report: Report; session: Session }[] }) {
  if (!items.length) {
    return <Empty>Insights that sessions report with the Ward tool show here.</Empty>;
  }
  return (
    <ul className="flex flex-col gap-2 pl-1">
      {items.map(({ report: r, session: s }) => (
        <li key={`${s.key}-${r.id}`} className="grid min-w-0 grid-cols-[1fr_auto] gap-x-2 text-[12px]">
          <p className="min-w-0 break-words text-foreground">{r.title}</p>
          <span className="font-mono text-[12px] text-subtle-foreground tabular-nums">{time(r.time)}</span>
          {r.detail && <p className="col-span-2 mt-0.5 break-words text-muted-foreground">{r.detail}</p>}
          <p className="col-span-2 mt-0.5 truncate font-mono text-[12px] text-subtle-foreground">
            {s.projectName} · {s.title}
          </p>
        </li>
      ))}
    </ul>
  );
}

function Scheduled({ items, now }: { items: { cron: Cron; session: Session }[]; now: number }) {
  if (!items.length) {
    return <Empty>Loops and scheduled prompts in open sessions show here. They update when a session finishes a turn.</Empty>;
  }
  return (
    <ul className="flex flex-col gap-2 pl-1">
      {items.map(({ cron: c, session: s }) => (
        <li key={`${s.key}-${c.id}`} className="grid min-w-0 grid-cols-[1fr_auto] gap-x-2 text-[12px]">
          <p title={c.prompt} className="min-w-0 truncate text-foreground">
            {c.prompt}
          </p>
          <span className="font-mono text-[12px] text-subtle-foreground tabular-nums">
            {c.nextAt ? (c.nextAt > now ? `in ${duration(c.nextAt - now)}` : "due") : ""}
          </span>
          <p className="col-span-2 mt-0.5 flex min-w-0 gap-1.5 font-mono text-[12px] text-subtle-foreground">
            <span className="shrink-0">{c.recurring ? c.schedule : `once · ${c.schedule}`}</span>
            <span className="min-w-0 truncate">
              · {s.projectName} · {s.title}
            </span>
          </p>
        </li>
      ))}
    </ul>
  );
}

function Empty({ children }: { children: ReactNode }) {
  return <p className="pl-1 text-[12px] text-subtle-foreground">{children}</p>;
}
