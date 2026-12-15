// SPDX-License-Identifier: MIT
/** apps/frontend/src/utils/heartbeat.ts — flag shared by the chat stream and the thread: the stream's heartbeat glides the thread to its bottom, and is the only writer. */

let active = false;

export function markHeartbeat(isActive: boolean): void {
  active = isActive;
}

export function isHeartbeatActive(): boolean {
  return active;
}
