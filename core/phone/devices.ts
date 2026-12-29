// The phones that may answer for you. A phone joins with a one-time code that
// Ward shows on the Mac, and gets a key of its own. Ward keeps only the key's
// hash, so its file does not let anyone in.

import { createHash, randomBytes, randomInt, timingSafeEqual } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { generateVAPIDKeys, type PushSubscription } from "web-push";

export const CODE_MS = 10 * 60_000;
const MAX_TRIES = 5; // wrong codes before the code stops working
const LETTERS = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"; // none that look alike: no I, L, O, 0 or 1

export interface Device {
  id: string;
  name: string;
  hash: string;
  addedAt: number;
  seenAt: number;
  push?: PushSubscription;
}

interface Saved {
  details: boolean; // alerts show what the prompt asks, not only the project
  vapid?: { publicKey: string; privateKey: string }; // signs the alerts
  devices: Device[];
}

const hash = (text: string) => createHash("sha256").update(text).digest("hex");
const same = (a: string, b: string) => timingSafeEqual(Buffer.from(a, "hex"), Buffer.from(b, "hex"));
const plain = (code: string) => code.toUpperCase().replace(/[^A-Z0-9]/g, "");

export class Devices {
  private saved: Saved = { details: false, devices: [] };
  private code?: { text: string; until: number; tries: number };
  private writing: Promise<void> = Promise.resolve();
  private path?: string;
  /** Called with the id of a device you removed, to close its connections. */
  onRemove?: (id: string) => void;

  constructor(path?: string) {
    this.path = path;
  }

  async load() {
    if (!this.path) return;
    try {
      const data = JSON.parse(await readFile(this.path, "utf8")) as Partial<Saved>;
      this.saved = { details: data.details === true, vapid: data.vapid, devices: Array.isArray(data.devices) ? data.devices : [] };
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") console.warn("[ward] could not read the paired phones", error);
    }
  }

  get details() {
    return this.saved.details;
  }

  get list(): readonly Device[] {
    return this.saved.devices;
  }

  setDetails(on: boolean) {
    this.saved.details = on;
    return this.save();
  }

  /** A new code to pair one phone. It replaces the last one. */
  newCode(now = Date.now()) {
    const text = Array.from({ length: 8 }, () => LETTERS[randomInt(LETTERS.length)]).join("");
    this.code = { text, until: now + CODE_MS, tries: 0 };
    return this.currentCode(now)!;
  }

  currentCode(now = Date.now()) {
    if (!this.code || this.code.until <= now) return undefined;
    return { text: `${this.code.text.slice(0, 4)}-${this.code.text.slice(4)}`, until: this.code.until };
  }

  /** Takes the code and gives the phone its key, once. */
  async pair(code: string, name: string, now = Date.now()): Promise<{ key: string; device: Device }> {
    const open = this.code;
    if (!open || open.until <= now) throw new Error("This code has expired. Make a new one in Ward on your Mac.");
    if (!same(hash(plain(code)), hash(open.text))) {
      if (++open.tries >= MAX_TRIES) this.code = undefined;
      throw new Error(this.code ? "That code is not right. Check it and try again." : "Too many wrong codes. Make a new one in Ward on your Mac.");
    }
    this.code = undefined;
    const key = randomBytes(32).toString("base64url");
    const device: Device = { id: randomBytes(6).toString("hex"), name: name.slice(0, 40) || "Phone", hash: hash(key), addedAt: now, seenAt: now };
    this.saved.devices.push(device);
    await this.save();
    return { key, device };
  }

  /** The device this key belongs to. */
  find(key: string | undefined, now = Date.now()): Device | undefined {
    if (!key) return undefined;
    const h = hash(key);
    const device = this.saved.devices.find((d) => same(d.hash, h));
    if (device && now - device.seenAt > 60_000) {
      device.seenAt = now;
      void this.save();
    }
    return device;
  }

  async remove(id: string) {
    this.saved.devices = this.saved.devices.filter((d) => d.id !== id);
    this.onRemove?.(id);
    await this.save();
  }

  async setPush(id: string, push: PushSubscription | undefined) {
    const device = this.saved.devices.find((d) => d.id === id);
    if (!device) return;
    device.push = push;
    await this.save();
  }

  /** The key pair that signs alerts, made at the first use. */
  async vapid() {
    if (!this.saved.vapid) {
      this.saved.vapid = generateVAPIDKeys();
      await this.save();
    }
    return this.saved.vapid;
  }

  private save() {
    const { path } = this;
    if (!path) return Promise.resolve();
    // One write at a time, each with the newest state.
    this.writing = this.writing.then(async () => {
      await mkdir(dirname(path), { recursive: true });
      await writeFile(`${path}.new`, JSON.stringify(this.saved, null, 2), { mode: 0o600 });
      await rename(`${path}.new`, path);
    }).catch((error) => console.warn("[ward] could not save the paired phones", error));
    return this.writing;
  }
}
