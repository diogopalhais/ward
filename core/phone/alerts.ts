// Alerts on your phone when a session waits on you, with web push. The alert
// goes through the push service of the phone's maker (Apple, for an iPhone),
// encrypted so that only the phone can read it.

import { sendNotification, type PushSubscription } from "web-push";
import { askedText, needsYou } from "../needs.ts";
import type { Session } from "../types.ts";
import type { Devices } from "./devices.ts";

/** An answer on the Mac within this time needs no alert. */
export const ALERT_AFTER_MS = 10_000;

const PUSH_HOSTS = /(^|\.)(push\.apple\.com|fcm\.googleapis\.com|push\.services\.mozilla\.com|notify\.windows\.com)$/;

/** Reads a subscription from a phone. Ward sends only to the known push services, not to any address it is given. */
export function readSubscription(body: any): PushSubscription {
  const url = URL.canParse(body?.endpoint) ? new URL(body.endpoint) : undefined;
  const { p256dh, auth } = body?.keys ?? {};
  if (url?.protocol !== "https:" || url.port || !PUSH_HOSTS.test(url.hostname) || typeof p256dh !== "string" || typeof auth !== "string") {
    throw new Error("This browser's push service is not one that Ward knows.");
  }
  return { endpoint: url.href, keys: { p256dh, auth } };
}

const cut = (text: string, max: number) => (text.length > max ? `${text.slice(0, max - 1)}…` : text);

/** The first line of an alert: which agent it is about. */
export const alertTitle = (s: Pick<Session, "title">, what: "needs you" | "finished") => `Agent “${cut(s.title, 80)}” ${what}`;

/** What the alert says: the agent and its project. What it asks shows only with details, because a lock screen is not private. */
export function alertText(s: Pick<Session, "key" | "projectName" | "title" | "waiting" | "asks">, details: boolean) {
  const text = details ? askedText(s) : undefined;
  return { key: s.key, title: alertTitle(s, "needs you"), body: cut(text ? `${s.projectName}: ${text}` : s.projectName, 300) };
}

export class Alerts {
  private timers = new Map<string, NodeJS.Timeout>();
  private devices: Devices;
  private find: (key: string) => Session | undefined;

  constructor(devices: Devices, find: (key: string) => Session | undefined) {
    this.devices = devices;
    this.find = find;
  }

  /** A session started to need you: alert the phones if it still does a little later. */
  waiting(session: Session) {
    const { key } = session;
    clearTimeout(this.timers.get(key));
    if (!this.devices.list.some((d) => d.push)) return;
    this.timers.set(
      key,
      setTimeout(() => {
        this.timers.delete(key);
        const now = this.find(key);
        if (!now || !needsYou(now) || now.outgoing) return;
        void this.send(alertText(now, this.devices.details));
      }, ALERT_AFTER_MS),
    );
  }

  stop() {
    for (const timer of this.timers.values()) clearTimeout(timer);
    this.timers.clear();
  }

  /** Sends to every phone with alerts on. Returns how many took it. */
  async send(message: { key?: string; title: string; body: string }) {
    const phones = this.devices.list.filter((d) => d.push);
    if (!phones.length) return 0;
    const keys = await this.devices.vapid();
    const results = await Promise.all(
      phones.map(async (d) => {
        try {
          await sendNotification(d.push!, JSON.stringify(message), {
            // Push services want a contact for the sender. Ward gives none that names you.
            vapidDetails: { subject: "https://example.com", ...keys },
            TTL: 10 * 60, // a phone that was off gets no old alerts
            urgency: "high",
            timeout: 10_000,
          });
          return true;
        } catch (error) {
          const status = (error as { statusCode?: number }).statusCode;
          if (status === 404 || status === 410) await this.devices.setPush(d.id, undefined); // alerts were turned off on the phone
          else console.warn(`[ward] an alert was not sent${status ? ` (${status})` : ""}`, status ? "" : error);
          return false;
        }
      }),
    );
    return results.filter(Boolean).length;
  }
}
