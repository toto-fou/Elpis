// SPDX-License-Identifier: MIT
/** packages/http/src/port-probe.ts — is something listening on a port? */
import { connect } from "node:net";
import type { Socket } from "node:net";

/** A brief TCP connection, nothing sent; a port out of range answers no. */
export function portAnswers(host: string, port: number, timeoutMs: number): Promise<boolean> {
  return new Promise((resolve) => {
    let socket: Socket;
    try {
      socket = connect({ host, port, timeout: timeoutMs });
    } catch {
      resolve(false);
      return;
    }
    const settle = (answered: boolean): void => {
      socket.destroy();
      resolve(answered);
    };
    socket.once("connect", () => settle(true));
    socket.once("timeout", () => settle(false));
    socket.once("error", () => settle(false));
  });
}
