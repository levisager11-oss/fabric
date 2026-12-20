// Toki's script adds window.toki inside Toki. Everywhere else these calls do nothing (or fail with "not_in_toki").
export interface CreationItem { id: string; name: string; by: string; picture: string; remixOf: string | null; at: string; mine: boolean }
export interface Creation extends CreationItem { data: string }
type ShareState = "ready" | "login" | "off";

interface TokiApi {
  score(n: number, board?: string): void;
  achievement(id: string): void;
  event(name: string): void;
  share(c: { name: string; data: string; picture: string; remixOf: string | null }): Promise<{ id: string }>;
  creations(o: { list: "new" | "friends" | "mine"; after?: string | null; limit?: number }): Promise<{ items: CreationItem[]; next: string | null }>;
  creation(id: string): Promise<Creation>;
  unshare(id: string): Promise<boolean>;
  report(id: string): Promise<boolean>;
  onCreation(fn: (id: string) => void): void;
  onShare(fn: (state: ShareState) => void): void;
  shareState?: ShareState | null;
}
const api = (): TokiApi | undefined => (window as unknown as { toki?: TokiApi }).toki;

/** A failure Toki reports with a code: not_in_toki, login, off, too_big, limit, name, gone, busy or error. */
const fail = (code: string) => Object.assign(new Error("toki: " + code), { code });
function call<T>(f: (a: TokiApi) => Promise<T> | undefined): Promise<T> {
  try {
    const a = api();
    const p = a ? f(a) : undefined;
    return p ?? Promise.reject(fail("not_in_toki"));
  } catch {
    return Promise.reject(fail("error"));
  }
}

export const toki = {
  score(n: number, board?: string): void {
    try { if (board) api()?.score?.(n, board); else api()?.score?.(n); } catch { /* not in Toki */ }
  },
  achievement(id: string): void {
    try { api()?.achievement?.(id); } catch { /* not in Toki */ }
  },
  /** A stats moment: Toki counts each name once per player and day. */
  event(name: string): void {
    try { api()?.event?.(name); } catch { /* not in Toki */ }
  },
  share: (c: { name: string; data: string; picture: string; remixOf: string | null }) => call((a) => a.share?.(c)),
  creations: (list: "new" | "friends" | "mine", after: string | null) => call((a) => a.creations?.({ list, after, limit: 12 })),
  creation: (id: string) => call((a) => a.creation?.(id)),
  unshare: (id: string) => call((a) => a.unshare?.(id)),
  report: (id: string) => call((a) => a.report?.(id)),
  onCreation(fn: (id: string) => void): void {
    try { api()?.onCreation?.(fn); } catch { /* not in Toki */ }
  },
  onShare(fn: (state: ShareState) => void): void {
    try { api()?.onShare?.(fn); } catch { /* not in Toki */ }
  },
};

/** The error code of a failed Toki call. */
export const errCode = (e: unknown): string => (e && typeof e === "object" && "code" in e ? String((e as { code: unknown }).code) : "error");
