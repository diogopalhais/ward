// The limits you set for an agent: what it may cost, and how long it may work
// without a stop. Ward warns when an agent passes one, and stops nothing. The
// window uses this file too, so it imports nothing from Node.

import type { Caps, Session } from "./types.ts";

/** The limits an agent is over now. */
export function overCaps(s: Pick<Session, "state" | "stateSince" | "cost">, caps: Caps, now: number): Caps | undefined {
  const cost = caps.cost !== undefined && (s.cost ?? 0) >= caps.cost ? caps.cost : undefined;
  const minutes = caps.minutes !== undefined && s.state === "working" && now - s.stateSince >= caps.minutes * 60_000 ? caps.minutes : undefined;
  return cost === undefined && minutes === undefined ? undefined : { ...(cost !== undefined && { cost }), ...(minutes !== undefined && { minutes }) };
}

/** The limits passed since the last look. */
export function passed(before: Caps | undefined, after: Caps | undefined): (keyof Caps)[] {
  return (["cost", "minutes"] as const).filter((k) => after?.[k] !== undefined && before?.[k] === undefined);
}

const dollars = (n: number) => `$${Number.isInteger(n) ? n : n.toFixed(2)}`;
export const capText = (what: keyof Caps, caps: Caps) =>
  what === "cost" ? `passed ${dollars(caps.cost!)}` : `has worked for ${caps.minutes} ${caps.minutes === 1 ? "minute" : "minutes"} without a stop`;

/** Reads limits from a request or the settings file. Null or nothing means no limit. */
export function readCaps(body: any): Caps {
  const read = (value: unknown, name: string, max: number, whole: boolean) => {
    if (value === undefined || value === null) return undefined;
    if (typeof value !== "number" || !(value > 0) || value > max || (whole && !Number.isInteger(value))) throw new Error(`Give ${name} from ${whole ? 1 : 0.01} to ${max}.`);
    return value;
  };
  const cost = read(body?.cost, "a cost", 10_000, false);
  const minutes = read(body?.minutes, "whole minutes", 1440, true);
  return { ...(cost !== undefined && { cost }), ...(minutes !== undefined && { minutes }) };
}
