import { Search } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { shownState } from "../core/needs.ts";
import type { Session } from "../core/types.ts";
import { Creature, poseOf } from "@/components/creature/creature";
import { StatusBadge } from "@/components/status-badge/status-badge";
import { cn } from "@/lib/utils";
import { findSessions } from "./find.ts";
import { reveal } from "./reveal.ts";

const SHOW = 8;

export function SearchButton({ open, onToggle }: { open: boolean; onToggle: () => void }) {
  return (
    <button
      type="button"
      id="search-button"
      aria-expanded={open}
      aria-controls="search"
      aria-label="Find a session"
      title="Find a session (/)"
      onClick={onToggle}
      className="grid size-7 shrink-0 place-items-center rounded-md text-muted-foreground transition-[background-color,color] hover:bg-foreground/5 hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring aria-expanded:bg-foreground/5 aria-expanded:text-foreground"
    >
      <Search size={13} strokeWidth={2} aria-hidden />
    </button>
  );
}

/** Finds a session and shows its card. ↑ ↓ choose, Return shows it, Escape closes. */
export function SearchPanel({ sessions, onClose }: { sessions: Session[]; onClose: () => void }) {
  const [query, setQuery] = useState("");
  const [at, setAt] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => input.current?.focus(), []);
  const found = findSessions(sessions, query);
  const shown = found.slice(0, SHOW);
  const index = Math.min(at, shown.length - 1);

  function pick(s: Session | undefined) {
    if (!s) return;
    onClose();
    reveal(s.key);
  }

  return (
    <section id="search" aria-label="Find a session" className="px-4 pb-3 text-[12px]">
      <input
        ref={input}
        type="text"
        role="combobox"
        aria-expanded={shown.length > 0}
        aria-controls="search-results"
        aria-activedescendant={shown[index] ? `find-${shown[index].key}` : undefined}
        aria-label="Find a session"
        placeholder="Title, project, branch or what you asked"
        autoComplete="off"
        spellCheck={false}
        value={query}
        onChange={(e) => {
          setQuery(e.target.value);
          setAt(0);
        }}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing) return;
          if (e.key === "Escape") {
            onClose();
            document.getElementById("search-button")?.focus();
          } else if (e.key === "Enter") pick(shown[index]);
          else if (e.key === "ArrowDown") setAt(Math.min(shown.length - 1, index + 1));
          else if (e.key === "ArrowUp") setAt(Math.max(0, index - 1));
          else return;
          e.preventDefault();
        }}
        className="h-8 w-full rounded-md border border-border bg-card px-2.5 text-[13px] text-foreground placeholder:text-subtle-foreground focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring"
      />
      <ul id="search-results" role="listbox" aria-label="Sessions" className="mt-1.5">
        {shown.map((s, i) => (
          <li
            key={s.key}
            id={`find-${s.key}`}
            role="option"
            aria-selected={i === index}
            onPointerMove={() => i !== index && setAt(i)}
            onClick={() => pick(s)}
            className={cn("flex min-h-7 min-w-0 cursor-default items-center gap-2 rounded-md px-2", i === index && "bg-foreground/[0.07]")}
          >
            <Creature hash={s.key} pose={poseOf(shownState(s))} size={14} still />
            <span title={s.title} className="min-w-0 truncate font-medium text-foreground">{s.title}</span>
            <span className="max-w-[35%] min-w-0 truncate text-subtle-foreground">{s.projectName}</span>
            <StatusBadge status={shownState(s)} className="ml-auto" />
          </li>
        ))}
      </ul>
      <p role="status" className={cn("px-2 text-muted-foreground", shown.length > 0 && found.length <= SHOW && "sr-only")}>
        {!found.length ? "No session matches." : found.length > SHOW ? `${found.length - SHOW} more: type to narrow the list.` : `${found.length} found`}
      </p>
    </section>
  );
}
