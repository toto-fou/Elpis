// SPDX-License-Identifier: MIT
// Relais filtrant du navigateur (proxy_guard.ts) : requêtes http, tunnels
// CONNECT, refus avec page explicite, connexion à l'adresse JUGÉE (et non à
// une nouvelle résolution).

import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "fs";
import http from "http";
import net from "net";
import type { AddressInfo } from "net";
import { startRelay, replyHeaders } from "../src/proxy_guard.ts";

function serveurCible(): Promise<http.Server> {
  return new Promise((resolve) => {
    const s = http.createServer((req, res) => {
      res.writeHead(200, { "content-type": "text/plain", "x-hote-recu": req.headers.host || "" });
      res.end("cible " + req.url);
    });
    s.listen(0, "127.0.0.1", () => resolve(s));
  });
}

// Vérificateur de test : « permis.test » → la cible locale, tout le reste refusé.
const verifier = async (hote: string) =>
  hote === "permis.test" ? { ok: true, adresse: "127.0.0.1" } : { ok: false, motif: `interdit (${hote})` };

function viaRelais(
  relaisPort: number,
  urlAbsolue: string,
): Promise<{ status: number | undefined; corps: string; entetes: http.IncomingHttpHeaders }> {
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        host: "127.0.0.1",
        port: relaisPort,
        method: "GET",
        path: urlAbsolue,
        headers: { host: new URL(urlAbsolue).host },
      },
      (res) => {
        let corps = "";
        res.on("data", (d) => {
          corps += d;
        });
        res.on("end", () => resolve({ status: res.statusCode, corps, entetes: res.headers }));
      },
    );
    req.on("error", reject);
    req.end();
  });
}

function connect(relaisPort: number, cible: string): Promise<{ socket: net.Socket; entete: string }> {
  return new Promise((resolve, reject) => {
    const s = net.connect(relaisPort, "127.0.0.1", () =>
      s.write(`CONNECT ${cible} HTTP/1.1\r\nHost: ${cible}\r\n\r\n`),
    );
    let tampon = "";
    s.on("data", (d) => {
      tampon += d.toString();
      if (tampon.includes("\r\n\r\n")) resolve({ socket: s, entete: tampon.split("\r\n")[0]! });
    });
    s.on("error", reject);
    s.on("close", () => reject(new Error("closed")));
  });
}

test("http : destination permise relayée, avec le nom d’origine", async () => {
  const cible = await serveurCible();
  const relais = await startRelay({ verify: verifier });
  try {
    const r = await viaRelais(
      relais.port,
      `http://permis.test:${(cible.address() as AddressInfo).port}/a?b=1`,
    );
    assert.equal(r.status, 200);
    assert.equal(r.corps, "cible /a?b=1");
    assert.equal(r.entetes["x-hote-recu"], `permis.test:${(cible.address() as AddressInfo).port}`);
  } finally {
    await relais.close();
    cible.close();
  }
});

test("http : destination refusée → 403 avec message clair", async () => {
  const relais = await startRelay({ verify: verifier });
  try {
    const r = await viaRelais(relais.port, "http://127.0.0.1:9/secret");
    assert.equal(r.status, 403);
    assert.match(r.corps, /browser policy: interdit \(127\.0\.0\.1\)/);
  } finally {
    await relais.close();
  }
});

test("tunnel CONNECT : permis → établi et fonctionnel ; refusé → 403", async () => {
  const cible = await serveurCible();
  const relais = await startRelay({ verify: verifier });
  try {
    const ok = await connect(relais.port, `permis.test:${(cible.address() as AddressInfo).port}`);
    assert.match(ok.entete, /200/);
    const reponse = await new Promise<string>((resolve) => {
      let t = "";
      ok.socket.on("data", (d) => {
        t += d;
        if (t.includes("cible /tunnel")) resolve(t);
      });
      ok.socket.write("GET /tunnel HTTP/1.1\r\nHost: permis.test\r\nConnection: close\r\n\r\n");
    });
    assert.match(reponse, /cible \/tunnel/);
    ok.socket.destroy();
    const non = await connect(relais.port, "metadata.test:80");
    assert.match(non.entete, /403/);
    non.socket.destroy();
  } finally {
    await relais.close();
    cible.close();
  }
});

test("un client qui coupe (RST) pendant le jugement ne fait pas tomber le service", async () => {
  let libere!: () => void;
  const attente = new Promise<void>((r) => {
    libere = r;
  });
  const lent = async (hote: string) => {
    await attente;
    return verifier(hote);
  };
  const relais = await startRelay({ verify: lent });
  const erreurs: unknown[] = [];
  const capter = (e: unknown) => erreurs.push(e);
  process.on("uncaughtException", capter);
  try {
    for (const premiere of [
      (_c: net.Socket) => `CONNECT permis.test:443 HTTP/1.1\r\nHost: permis.test:443\r\n\r\n`,
      (_c: net.Socket) =>
        "GET http://permis.test/ws HTTP/1.1\r\nHost: permis.test\r\nConnection: Upgrade\r\n" +
        "Upgrade: websocket\r\n\r\n",
    ]) {
      await new Promise<void>((resolve) => {
        const s = net.connect(relais.port, "127.0.0.1", () => {
          s.write(premiere(s));
          setTimeout(() => {
            s.resetAndDestroy();
            resolve();
          }, 50);
        });
        s.on("error", () => {});
      });
    }
    libere();
    await new Promise((r) => setTimeout(r, 100));
    assert.deepEqual(erreurs, []);
    // Le relais répond toujours.
    const r = await viaRelais(relais.port, "http://interdit.test/");
    assert.equal(r.status, 403);
  } finally {
    process.removeListener("uncaughtException", capter);
    await relais.close();
  }
});

test("another user of the sandbox cannot go out through the relay of the browser", async () => {
  const target = await serveurCible();
  const judged: string[] = [];
  const relay = await startRelay({ verify: (host) => (judged.push(host), verifier(host)) });
  const url = `http://permis.test:${(target.address() as AddressInfo).port}/`;
  const own = process.getuid!;
  try {
    process.getuid = () => own() + 1;
    await assert.rejects(viaRelais(relay.port, url));
    await assert.rejects(connect(relay.port, url.slice(7, -1)));
    assert.deepEqual(judged, []);
    process.getuid = own;
    assert.equal((await viaRelais(relay.port, url)).status, 200);
  } finally {
    process.getuid = own;
    await relay.close();
    target.close();
  }
});

test("connections opened together: each one is told from those of another user, by a reading shared with the others", async () => {
  const target = await serveurCible();
  const relay = await startRelay({ verify: verifier });
  const url = `http://permis.test:${(target.address() as AddressInfo).port}/`;
  const reading = fs.promises.readFile;
  let readings = 0;
  fs.promises.readFile = ((...args: Parameters<typeof reading>) => {
    readings++;
    return reading(...args);
  }) as typeof reading;
  try {
    const all = await Promise.all(Array.from({ length: 40 }, () => viaRelais(relay.port, url)));
    assert.deepEqual(new Set(all.map((r) => r.status)), new Set([200]));
    assert.ok(readings < 40, `${readings} readings`);
  } finally {
    fs.promises.readFile = reading;
    await relay.close();
    target.close();
  }
});

test("the judge is told when the browser is done with a destination, ended or left half-way", async () => {
  const target = http.createServer((req, res) => void (req.url === "/held" ? res.write("…") : res.end("ok")));
  await new Promise<void>((r) => target.listen(0, "127.0.0.1", r));
  const port = (target.address() as AddressInfo).port;
  let open = 0;
  const relay = await startRelay({
    verify: async (host) => ({ ...(await verifier(host)), over: () => void open-- }),
  });
  const counted = async (left: number): Promise<void> => {
    for (let i = 0; open !== left && i < 50; i++) await new Promise((r) => setTimeout(r, 20));
    assert.equal(open, left);
  };
  try {
    open = 1;
    await viaRelais(relay.port, `http://permis.test:${port}/`);
    await counted(0);
    open = 1;
    const held = await ouvrir(relay.port);
    held.write(`GET http://permis.test:${port}/held HTTP/1.1\r\nHost: permis.test\r\n\r\n`);
    await new Promise((r) => held.once("data", r));
    assert.equal(open, 1);
    held.destroy();
    await counted(0);
    open = 1;
    const tunnel = await connect(relay.port, `permis.test:${port}`);
    assert.equal(open, 1);
    tunnel.socket.destroy();
    await counted(0);
  } finally {
    await relay.close();
    target.closeAllConnections();
    target.close();
  }
});

// ── Authentification HTTP à travers le relais ───────────────────────────────

// Requête brute par le relais sur UNE connexion donnée → lignes de la réponse.
function brut(socket: net.Socket, hote: string, port: number, chemin: string): Promise<string[]> {
  return new Promise((resolve, reject) => {
    let recu = "";
    const lire = (d: Buffer) => {
      recu += d;
      const fin = recu.indexOf("\r\n\r\n");
      if (fin < 0) return;
      const tete = recu.slice(0, fin);
      const m = /content-length: (\d+)/i.exec(tete);
      if (recu.length < fin + 4 + (m ? parseInt(m[1]!, 10) : 0)) return;
      socket.off("data", lire);
      resolve(tete.split("\r\n"));
    };
    socket.on("data", lire);
    socket.once("error", reject);
    socket.write(`GET http://${hote}:${port}${chemin} HTTP/1.1\r\nHost: ${hote}:${port}\r\n\r\n`);
  });
}

function ouvrir(port: number): Promise<net.Socket> {
  return new Promise((resolve, reject) => {
    const s = net.connect(port, "127.0.0.1", () => resolve(s));
    s.once("error", reject);
  });
}

test("replyHeaders : un en-tête répété le reste, saut par saut retiré", () => {
  const e = replyHeaders([
    "WWW-Authenticate",
    "Negotiate",
    "Connection",
    "keep-alive",
    "WWW-Authenticate",
    "NTLM",
    "Content-Type",
    "text/html",
  ]);
  assert.deepEqual(e["www-authenticate"], ["Negotiate", "NTLM"]);
  assert.equal(e["content-type"], "text/html");
  assert.equal("connection" in e, false);
});

test("http : plusieurs WWW-Authenticate arrivent en lignes séparées (IIS : Negotiate + NTLM)", async () => {
  const cible = http.createServer((req, res) => {
    res.writeHead(401, { "WWW-Authenticate": ["Negotiate", "NTLM", 'Basic realm="z"'], "content-length": 0 });
    res.end();
  });
  await new Promise<void>((r) => cible.listen(0, "127.0.0.1", r));
  const relais = await startRelay({ verify: verifier });
  const s = await ouvrir(relais.port);
  try {
    const lignes = await brut(s, "permis.test", (cible.address() as AddressInfo).port, "/");
    const defis = lignes.filter((l) => /^www-authenticate:/i.test(l)).map((l) => l.split(": ")[1]);
    assert.deepEqual(defis, ["Negotiate", "NTLM", 'Basic realm="z"']);
  } finally {
    s.destroy();
    await relais.close();
    cible.close();
  }
});

test("http : une connexion amont par connexion cliente, jamais partagée entre clients", async () => {
  // La cible répond le port source de la connexion qu'elle voit : même
  // client → même connexion amont (NTLM tient) ; autre client → autre connexion.
  const cible = http.createServer((req, res) => {
    const corps = String(req.socket.remotePort);
    res.writeHead(200, { "content-length": corps.length, "x-amont": corps });
    res.end(corps);
  });
  await new Promise<void>((r) => cible.listen(0, "127.0.0.1", r));
  const relais = await startRelay({ verify: verifier });
  const port = (cible.address() as AddressInfo).port;
  const amont = (lignes: string[]) => lignes.find((l) => /^x-amont:/i.test(l))!.split(": ")[1];
  const a = await ouvrir(relais.port);
  const b = await ouvrir(relais.port);
  try {
    const a1 = amont(await brut(a, "permis.test", port, "/1"));
    const a2 = amont(await brut(a, "permis.test", port, "/2"));
    const b1 = amont(await brut(b, "permis.test", port, "/1"));
    const a3 = amont(await brut(a, "permis.test", port, "/3"));
    assert.equal(a1, a2);
    assert.equal(a1, a3);
    assert.notEqual(a1, b1);
  } finally {
    a.destroy();
    b.destroy();
    await relais.close();
    cible.close();
  }
});
