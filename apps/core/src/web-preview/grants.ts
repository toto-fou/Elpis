// SPDX-License-Identifier: MIT
/** apps/core/src/web-preview/grants.ts — who may see which previewed server: a single-use ticket asked for by the editor, then a grant held in the preview's cookie, both kept in memory and tied to the Elpis session that asked. */
import { randomBytes } from "node:crypto";

export interface GrantTarget {
  readonly uid: number;
  readonly port: number;
  /** Origin of the preview and of the Elpis page that frames it. */
  readonly origin: string;
  readonly embedder: string;
  /** The Elpis session is still open. */
  readonly isLive: () => Promise<boolean>;
}

const TICKET_MS = 60_000;
const GRANT_MS = 12 * 3_600_000;
const CHECK_MS = 10_000;
const MAX_TICKETS_PER_ACCOUNT = 20;
const MAX_GRANTS_PER_ACCOUNT = 10;

/** Access to one server, closed with the session: `onEnd` cuts the open connections. */
export class Grant {
  target: GrantTarget;
  private expires: number;
  private readonly open = new Set<() => void>();
  private checked = 0;
  private checking: Promise<boolean> | null = null;
  private ended = false;

  constructor(target: GrantTarget, now: number) {
    this.target = target;
    this.expires = now + GRANT_MS;
  }

  /** The session that asked last answers for the grant; its open connections stay. */
  renew(target: GrantTarget, now: number): void {
    this.target = target;
    this.expires = now + GRANT_MS;
    this.checked = 0;
    this.checking = null;
  }

  /** Session checked at most every 10 s, whatever the number of requests of a page. */
  async isValid(now = Date.now()): Promise<boolean> {
    if (this.ended || now > this.expires) return false;
    if (now - this.checked < CHECK_MS) return true;
    const { target } = this;
    this.checking ??= target.isLive().finally(() => (this.checking = null));
    const live = await this.checking;
    // Renewed meanwhile: the answer was about the former session.
    if (target !== this.target) return this.isValid(now);
    if (!live) return false;
    this.checked = now;
    return !this.ended;
  }

  /** Registers what to cut at the end, at once when it has come; returns what forgets it. */
  onEnd(cut: () => void): () => void {
    if (this.ended) cut();
    else this.open.add(cut);
    return () => void this.open.delete(cut);
  }

  /** Nothing left open: a next request checks the session itself. */
  isIdle(now: number): boolean {
    return this.open.size === 0 && now <= this.expires;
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

const randomId = (): string => randomBytes(32).toString("base64url");
/** The account is written in the name of a grant: the browser still tells whose data it keeps once the grant is gone. */
const accountOf = (id: string): string => id.split(".")[1] ?? "";

export class Grants {
  private readonly tickets = new Map<string, { target: GrantTarget; expires: number }>();
  private readonly grants = new Map<string, Grant>();

  ticket(target: GrantTarget, now = Date.now()): string {
    for (const [id, t] of this.tickets) if (t.expires < now) this.tickets.delete(id);
    const mine = [...this.tickets].filter(([, t]) => t.target.uid === target.uid);
    for (const [id] of mine.slice(0, Math.max(0, mine.length + 1 - MAX_TICKETS_PER_ACCOUNT)))
      this.tickets.delete(id);
    const id = randomId();
    this.tickets.set(id, { target, expires: now + TICKET_MS });
    return id;
  }

  /** Ticket exchanged once, for the Elpis page it was made for only; `otherAccount`: what this browser keeps may be someone else's. */
  exchange(
    ticket: string,
    held: string,
    page: string,
    now = Date.now(),
  ): { id: string; target: GrantTarget; otherAccount: boolean } | null {
    const t = this.tickets.get(ticket);
    if (t === undefined || t.expires < now || t.target.embedder !== page) return null;
    this.tickets.delete(ticket);
    const { target } = t;
    const otherAccount = accountOf(held) !== String(target.uid);
    const before = this.grants.get(held);
    if (
      before?.target.uid === target.uid &&
      before.target.port === target.port &&
      before.target.origin === target.origin
    ) {
      before.renew(target, now);
      return { id: held, target, otherAccount };
    }
    // This browser's cookie is about to change: nobody can use the former grant any more.
    this.end(held);
    const mine = [...this.grants].filter(([, g]) => g.target.uid === target.uid);
    for (const [id] of mine.slice(0, Math.max(0, mine.length + 1 - MAX_GRANTS_PER_ACCOUNT))) this.end(id);
    const id = `${randomId()}.${target.uid}`;
    this.grants.set(id, new Grant(target, now));
    return { id, target, otherAccount };
  }

  get(id: string): Grant | undefined {
    return this.grants.get(id);
  }

  end(id: string): void {
    this.grants.get(id)?.end();
    this.grants.delete(id);
  }

  /** Ends the grants whose session is over; called regularly, so that a WebSocket does not outlive a logout, nor stay when the session cannot be read. */
  async sweep(now = Date.now()): Promise<void> {
    await Promise.all(
      [...this.grants].map(async ([id, g]) => {
        if (g.isIdle(now)) return;
        try {
          if (!(await g.isValid(now))) this.end(id);
        } catch (e) {
          g.cutAll();
          throw e;
        }
      }),
    );
  }

  close(): void {
    for (const id of [...this.grants.keys()]) this.end(id);
    this.tickets.clear();
  }
}
