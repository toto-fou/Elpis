// SPDX-License-Identifier: MIT
/** apps/frontend/test/terminal/connection.test.ts — WebSocket du terminal : ouverture, battement, reconnexion, 4001 et fin de session liés à la génération, libération sans fuite de timers. */
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";

import { SessionManager } from "../../src/features/auth/session";
import { TerminalConnection } from "../../src/features/terminal/connection";
import type { ConnectionCallbacks, TerminalStatus } from "../../src/features/terminal/connection";
import { changeLanguage } from "../../src/platform/i18n";

class FakeSocket {
  readyState = 0;
  binaryType = "";
  sent: unknown[] = [];
  closing: [number | undefined, string | undefined] | null = null;
  onopen: (() => void) | null = null;
  onmessage: ((e: { data: unknown }) => void) | null = null;
  onclose: ((e: { code: number }) => void) | null = null;
  onerror: (() => void) | null = null;
  readonly url: string;
  constructor(url: string) {
    this.url = url;
  }
  send(d: unknown): void {
    this.sent.push(d);
  }
  close(code?: number, reason?: string): void {
    this.closing = [code, reason];
    this.readyState = 3;
  }
  open(): void {
    this.readyState = 1;
    this.onopen?.();
  }
  cut(code: number): void {
    this.readyState = 3;
    this.onclose?.({ code });
  }
}

function harness(opts: { reconnect?: boolean; fallback?: boolean; unknown?: boolean } = {}) {
  const session = new SessionManager();
  session.open({ id: 1, username: "u", is_admin: false, role: "user", avatar: null });
  const sockets: FakeSocket[] = [];
  const statuses: TerminalStatus[] = [];
  const outputs: number[][] = [];
  const written: string[] = [];
  const callbacks: ConnectionCallbacks = {
    status: (s) => statuses.push(s),
    output: (o) => outputs.push([...o]),
    size: () => ({ rows: 24, cols: 80 }),
    write: (t) => written.push(t),
    unknown: () => opts.unknown ?? true,
    initialFailure: () => opts.fallback ?? false,
    shouldReconnect: () => opts.reconnect ?? true,
  };
  const conn = new TerminalConnection(
    session,
    {
      url: () => "ws://x/t",
      heartbeatMs: 25_000,
      reconnectMs: 1_200,
      factory: (u) => {
        const s = new FakeSocket(u);
        sockets.push(s);
        return s as unknown as WebSocket;
      },
    },
    callbacks,
  );
  return { session, conn, sockets, statuses, outputs, written };
}

describe("ConnexionTerminal", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("ouverture : taille envoyée, battement, sortie binaire et envoi", async () => {
    const b = harness();
    const p = b.conn.connect();
    b.sockets[0]?.open();
    await expect(p).resolves.toBe(true);
    expect(b.statuses).toEqual(["connecting", "open"]);
    expect(b.sockets[0]?.sent[0]).toBe(JSON.stringify({ op: "resize", rows: 24, cols: 80 }));
    vi.advanceTimersByTime(25_000);
    expect(b.sockets[0]?.sent[1]).toBe(JSON.stringify({ op: "ping" }));
    b.sockets[0]?.onmessage?.({ data: new Uint8Array([104, 105]).buffer });
    expect(b.outputs).toEqual([[104, 105]]);
    expect(b.conn.send("a")).toBe(true);
    expect(b.conn.resize(30, 100)).toBe(true);
  });

  it("coupure après ouverture : reconnexion différée, puis nouveau shell signalé", async () => {
    const b = harness();
    const p = b.conn.connect();
    b.sockets[0]?.open();
    await p;
    b.sockets[0]?.onmessage?.({ data: JSON.stringify({ type: "hello", fresh_shell: true }) });
    b.sockets[0]?.cut(1006);
    expect(b.statuses.at(-1)).toBe("reconnecting");
    vi.advanceTimersByTime(1_200);
    expect(b.sockets).toHaveLength(2);
    b.sockets[1]?.open();
    b.sockets[1]?.onmessage?.({ data: JSON.stringify({ type: "hello", fresh_shell: true }) });
    expect(b.written.join("")).toContain("nouveau shell");
  });

  it("quota : l'avertissement puis la fermeture sont écrits dans la langue, depuis le pourcentage reçu", async () => {
    const b = harness();
    const p = b.conn.connect();
    b.sockets[0]?.open();
    await p;
    const quota = (closed: boolean): void =>
      b.sockets[0]?.onmessage?.({ data: JSON.stringify({ type: "quota", percent: 93, closed }) });
    quota(false);
    expect(b.written.at(-1)).toContain("Quota sandbox à 93 % — libérez de l'espace");
    onTestFinished(() => changeLanguage("fr"));
    await changeLanguage("en");
    quota(false);
    expect(b.written.at(-1)).toContain("Sandbox quota at 93%: free some space");
    quota(true);
    expect(b.written.at(-1)).toContain("SANDBOX QUOTA EXCEEDED: session closed");
  });

  it("4001 : expiration signalée pour la génération de la socket, sans repli ni reconnexion", async () => {
    const b = harness({ fallback: true });
    const p = b.conn.connect();
    b.sockets[0]?.open();
    await p;
    b.sockets[0]?.cut(4001);
    expect(b.session.state.status).toBe("signed_out");
    vi.advanceTimersByTime(10_000);
    expect(b.sockets).toHaveLength(1);
  });

  it("4001 d'une génération révolue : ignoré (la session courante reste ouverte)", async () => {
    const b = harness();
    const p = b.conn.connect();
    b.sockets[0]?.open();
    await p;
    const old = b.sockets[0];
    b.session.open({ id: 2, username: "v", is_admin: false, role: "user", avatar: null });
    expect(old?.closing).toEqual([1000, "session"]);
    old?.cut(4001);
    expect(b.session.state.status).toBe("signed_in");
  });

  it("session_expired puis fermeture : même traitement que 4001", async () => {
    const b = harness();
    const p = b.conn.connect();
    b.sockets[0]?.open();
    await p;
    b.sockets[0]?.onmessage?.({ data: JSON.stringify({ type: "session_expired" }) });
    b.sockets[0]?.cut(1000);
    expect(b.session.state.status).toBe("signed_out");
  });

  it("fin de session pendant l'attente de reconnexion : socket fermée et reprise annulée", async () => {
    const b = harness();
    const p = b.conn.connect();
    b.sockets[0]?.open();
    await p;
    b.sockets[0]?.cut(1006);
    b.session.end("logout");
    vi.advanceTimersByTime(5_000);
    expect(b.sockets).toHaveLength(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("échec avant ouverture : repli de l'appelant, 4004 traité, sinon fermé", async () => {
    const r = harness({ fallback: true });
    const p1 = r.conn.connect();
    r.sockets[0]?.cut(1006);
    await expect(p1).resolves.toBe(true);
    const i = harness();
    const p2 = i.conn.connect();
    i.sockets[0]?.cut(4004);
    await expect(p2).resolves.toBe(false);
    expect(i.statuses.at(-1)).toBe("connecting");
    const f = harness();
    const p3 = f.conn.connect();
    f.sockets[0]?.cut(1006);
    await expect(p3).resolves.toBe(false);
    expect(f.statuses.at(-1)).toBe("closed");
  });

  it("cycles ouverture/fermeture : aucune socket ni minuterie laissée", async () => {
    const b = harness();
    for (let n = 0; n < 5; n++) {
      const p = b.conn.connect();
      b.sockets[n]?.open();
      await p;
      b.conn.dispose();
      expect(b.sockets[n]?.closing).toEqual([1000, "unmount"]);
    }
    expect(vi.getTimerCount()).toBe(0);
    expect(b.conn.send("x")).toBe(false);
  });
});
