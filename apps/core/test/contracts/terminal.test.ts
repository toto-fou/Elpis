// SPDX-License-Identifier: MIT
/** apps/core/test/contracts/terminal.test.ts — WebSocket du terminal : trames de la vraie boucle du toolhost (PTY et socket factices) décodées par le contrat, contrôles du client compris par le serveur. */
import { describe, expect, it } from "vitest";

import { Terminal, Terminaux } from "@elpis/toolhost";
import { attendre, boucleWs, FausseSocket, FauxPty, journalMuet, tamponner } from "@elpis/toolhost/test";
import { schemaControleTerminal, schemaTrameTerminalServeur } from "@elpis/contracts";

function demarrer(): { pty: FauxPty; socket: FausseSocket; boucle: Promise<void> } {
  const pty = new FauxPty();
  const term = new Terminal(pty.commeIPty(), 1, "default", "/tmp", "elpis-sb-x");
  const socket = new FausseSocket();
  const ctx = {
    terminaux: new Terminaux({ journal: journalMuet }),
    base: () => Promise.reject(new Error("sans base")),
    journal: journalMuet,
  };
  return { pty, socket, boucle: boucleWs(socket.commeWs(), term, ctx, tamponner(socket.commeWs())) };
}

function textes(socket: FausseSocket): unknown[] {
  return socket.trames
    .filter((t) => !t.binaire)
    .map((t) => schemaTrameTerminalServeur.parse(JSON.parse(String(t.donnees))));
}

describe("contrat du WebSocket du terminal (boucle réelle du toolhost)", () => {
  it("accueil, pong, sortie binaire, redimensionnement, fin du shell puis 1000", async () => {
    const { pty, socket, boucle } = demarrer();
    await attendre(() => socket.trames.length > 0);
    socket.recevoir(JSON.stringify(schemaControleTerminal.parse({ op: "resize", rows: 40, cols: 120 })));
    socket.recevoir(JSON.stringify(schemaControleTerminal.parse({ op: "ping" })));
    socket.recevoir(Buffer.from("ls\r"), true);
    pty.emettre(Buffer.from("fichier.txt\r\n"));
    await attendre(() => socket.trames.length >= 3);
    pty.sortir();
    await boucle;
    expect(textes(socket)).toEqual([
      { type: "hello", fresh_shell: true },
      { type: "pong" },
      { type: "exit" },
    ]);
    expect(socket.trames.filter((t) => t.binaire).map((t) => String(t.donnees))).toEqual(["fichier.txt\r\n"]);
    expect(pty.tailles).toEqual([[40, 120]]);
    expect(Buffer.concat(pty.ecrits).toString()).toBe("ls\r");
    expect(socket.ferme).toBe(1000);
  });

  it("trames du serveur : `session_expired` du relais, types inconnus et formes invalides refusés", () => {
    expect(schemaTrameTerminalServeur.parse(JSON.parse('{"type": "session_expired"}'))).toEqual({
      type: "session_expired",
    });
    expect(schemaTrameTerminalServeur.safeParse({ type: "hello" }).success).toBe(false);
    expect(schemaTrameTerminalServeur.safeParse({ type: "autre" }).success).toBe(false);
  });

  it("contrôles du client : bornes de taille et de forme", () => {
    expect(schemaControleTerminal.safeParse({ op: "resize", rows: 0, cols: 80 }).success).toBe(false);
    expect(schemaControleTerminal.parse({ op: "resize", rows: 24, cols: 80 })).toEqual({
      op: "resize",
      rows: 24,
      cols: 80,
    });
  });
});
