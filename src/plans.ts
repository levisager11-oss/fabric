// The player's blueprint library (kept in localStorage, so it comes along when relocating) and publishing on Toki.
import { Blueprint, decode, encode, picture } from "./blueprint";
import type { Atlas } from "./sprites";
import { toki } from "./toki";

export interface SavedPlan { id: string; name: string; data: string; at: number; toki?: string; from?: string }

const KEY = "fabric-blueprints";
export const MAX_PLANS = 24;
export const NAME_MAX = 40;

export class Plans {
  list: SavedPlan[] = [];
  /** "ready" when the player can publish on Toki; "login" or "off" otherwise. */
  shareState: "ready" | "login" | "off" = "off";
  /** Whether Toki is around at all (browsing works without an account). */
  inToki = false;
  private thumbs = new Map<string, string>();

  constructor(private atlas: () => Atlas) {
    try {
      const raw = JSON.parse(localStorage.getItem(KEY) || "[]");
      if (Array.isArray(raw)) this.list = raw.filter((p) => p && typeof p.id === "string" && typeof p.data === "string" && decode(p.data)).slice(0, MAX_PLANS);
    } catch { /* no library yet */ }
    for (const p of this.list) p.name = cleanName(String(p.name ?? "")) || "?";
  }

  private store(): void {
    try { localStorage.setItem(KEY, JSON.stringify(this.list)); } catch { /* storage full or blocked */ }
  }

  get(id: string): SavedPlan | undefined { return this.list.find((p) => p.id === id); }

  add(bp: Blueprint, name: string, from?: string): SavedPlan {
    const p: SavedPlan = { id: Math.random().toString(36).slice(2, 10), name: cleanName(name) || "?", data: encode(bp), at: Date.now() };
    if (from) p.from = from;
    this.list.unshift(p);
    this.list.length = Math.min(this.list.length, MAX_PLANS);
    this.store();
    return p;
  }

  remove(id: string): void {
    this.list = this.list.filter((p) => p.id !== id);
    this.store();
  }

  full(): boolean { return this.list.length >= MAX_PLANS; }

  /** A small picture for the tray, made once per blueprint. */
  thumb(p: { id: string; data: string }): string {
    let url = this.thumbs.get(p.id);
    if (!url) {
      const bp = decode(p.data);
      url = bp ? picture(bp, this.atlas(), 80, 80).toDataURL() : "";
      this.thumbs.set(p.id, url);
    }
    return url;
  }

  /** Publishes on Toki; fails with Toki's error code. */
  async publish(p: SavedPlan): Promise<string> {
    const bp = decode(p.data);
    if (!bp) throw Object.assign(new Error("bad"), { code: "error" });
    const cv = picture(bp, this.atlas(), 320, 240);
    let pic = cv.toDataURL("image/webp", 0.85);
    if (!pic.startsWith("data:image/webp")) pic = cv.toDataURL("image/jpeg", 0.85);
    const r = await toki.share({ name: p.name, data: p.data, picture: pic, remixOf: p.from ?? null });
    p.toki = r.id;
    this.store();
    return r.id;
  }

  forget(tokiId: string): void {
    for (const p of this.list) if (p.toki === tokiId) delete p.toki;
    this.store();
  }
}

/** Names come from players: one line, no markup characters, at most 40 characters. */
export const cleanName = (s: string) => s.replace(/[\u0000-\u001f<>]/g, "").replace(/\s+/g, " ").trim().slice(0, NAME_MAX);
