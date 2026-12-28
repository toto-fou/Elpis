// SPDX-License-Identifier: MIT
/** apps/core/src/web-preview/views.ts — open previews: each has a random id in its address, shows one server of one account, and ends with the Elpis session that opened it; kept in memory. */
import { randomBytes } from "node:crypto";

import { CookieJar } from "./cookies";

/** Account and Elpis session behind a request. */
export interface Asker {
  readonly uid: number;
  readonly session: string;
}

/** The session that opened the view, and what it shows. */
interface ViewTarget extends Asker {
  readonly port: number;
  readonly language: string;
  /** Names of the headers added by a front end: none of the server's business. */
  readonly frontEnd: ReadonlySet<string>;
  /** The session is still open. */
  readonly isLive: () => Promise<boolean>;
}

/** Without a request that carries the session, as the page around the view sends every minute: an id alone, wherever it was copied, keeps nothing open. */
const IDLE_MS = 10 * 60_000;
const CHECK_MS = 10_000;
const COOKIES_MS = 12 * 3_600_000;
const MAX_VIEWS_PER_ACCOUNT = 16;
const MAX_JARS_PER_ACCOUNT = 16;

export class View {
  readonly target: ViewTarget;
  readonly cookies: CookieJar;
  /** Last page shown, for the servers that send back to where the person comes from. */
  page = "/";
  used: number;
  private checked: number;
  private checking: Promise<boolean> | null = null;
  private readonly open = new Set<() => void>();
  private ended = false;

  constructor(target: ViewTarget, cookies: CookieJar, now: number) {
    this.target = target;
    this.cookies = cookies;
    this.used = now;
    this.checked = now;
  }

  /** Session checked at most every 10 s, whatever the number of requests of a page. */
  async isValid(now = Date.now()): Promise<boolean> {
    if (this.ended) return false;
    if (now - this.checked < CHECK_MS) return true;
    this.checking ??= this.target.isLive().finally(() => (this.checking = null));
    if (!(await this.checking)) return false;
    this.checked = now;
    return !this.ended;
  }

  /** Registers what to cut at the end, at once when it has come; returns what forgets it. */
  onEnd(cut: () => void): () => void {
    if (this.ended) cut();
    else this.open.add(cut);
    return () => void this.open.delete(cut);
  }

  cutAll(): void {
    for (const cut of [...this.open]) cut();
    this.open.clear();
  }

  end(): void {
    this.ended = true;
    this.cutAll();
  }
}

/** Oldest use first. */
const byUse = (a: readonly [string, { used: number }], b: readonly [string, { used: number }]): number =>
  a[1].used - b[1].used;

export class Views {
  private readonly views = new Map<string, View>();
  private readonly jars = new Map<string, { jar: CookieJar; used: number }>();

  /** Opens a view and returns its id; an account keeps the ones it used last. */
  open(target: ViewTarget, now = Date.now()): string {
    const mine = [...this.views].filter(([, v]) => v.target.uid === target.uid).sort(byUse);
    for (const [id] of mine.slice(0, 1 - MAX_VIEWS_PER_ACCOUNT)) this.end(id);
    const id = randomBytes(32).toString("base64url");
    this.views.set(id, new View(target, this.jarOf(target, now), now));
    return id;
  }

  /** Cookies of a server, found again when its preview is opened again in the same session. */
  private jarOf({ uid, session, port }: ViewTarget, now: number): CookieJar {
    const key = `${uid}:${session}:${port}`;
    const kept = this.jars.get(key) ?? { jar: new CookieJar(), used: now };
    kept.used = now;
    this.jars.set(key, kept);
    const mine = [...this.jars].filter(([k]) => k.startsWith(`${uid}:`)).sort(byUse);
    for (const [k] of mine.slice(0, -MAX_JARS_PER_ACCOUNT)) this.jars.delete(k);
    return kept.jar;
  }

  /** The view behind an id, for a request that carries this Elpis session or none: nobody else's is ever told apart from no view at all. */
  async find(id: string, asker: Asker | null, now = Date.now()): Promise<View | null> {
    const view = this.views.get(id);
    if (view === undefined) return null;
    const { uid, session } = view.target;
    if (asker !== null && (asker.uid !== uid || asker.session !== session)) return null;
    if (await view.isValid(now)) {
      if (asker !== null) view.used = now;
      return view;
    }
    // Ended otherwise meanwhile: the session goes on, with its cookies.
    if (!this.views.has(id)) return null;
    this.end(id);
    for (const key of this.jars.keys()) if (key.startsWith(`${uid}:${session}:`)) this.jars.delete(key);
    return null;
  }

  end(id: string): void {
    this.views.get(id)?.end();
    this.views.delete(id);
  }

  /** Ends the views left alone and those whose session is over; called regularly, so that a WebSocket does not outlive a logout, nor stay when the session cannot be read. */
  async sweep(now = Date.now()): Promise<void> {
    for (const [key, { used }] of this.jars) if (now - used > COOKIES_MS) this.jars.delete(key);
    await Promise.all(
      [...this.views].map(async ([id, v]) => {
        try {
          if (now - v.used > IDLE_MS) this.end(id);
          else await this.find(id, null, now);
        } catch (e) {
          v.cutAll();
          throw e;
        }
      }),
    );
  }

  close(): void {
    for (const id of [...this.views.keys()]) this.end(id);
    this.jars.clear();
  }
}
