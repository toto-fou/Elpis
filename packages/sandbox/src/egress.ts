// SPDX-License-Identifier: MIT
/** packages/sandbox/src/egress.ts — network of the containers of this host: they have none of their own; each account gets a relay of the proxy, which asks here what its network profile, read live, lets out, and its container the route and the forwarder that lead to it. */
import { bestEffort, inParallel, inTurn } from "@elpis/common";
import type { Places } from "@elpis/common";
import { avecIdentite, beforeAuditStop, creerAgregatAudit, resolveUsername } from "@elpis/security";

import { proxiedRelay, stopProxy } from "./egress-proxy";
import type { ProxiedRelay } from "./egress-proxy";
import { egressAsk, egressJudge } from "./egress-rule";
import type { EgressOutcome } from "./egress-rule";
import { AGENT_MOUNT, agentDir } from "./montages";
import { chargerConfigBac, closedProfile, profilParId } from "./profils";
import type { ProfilReseau } from "./profils";

/** Account of the forwarder in the container: neither the one of the commands nor the one of the browser, which can thus not stop it. */
export const FORWARDER_USER = "10003:10003";
/** Address of the forwarder's DNS server, given to every container. */
export const FORWARDER_DNS = "198.18.0.1";
const EGRESS_SCRIPT = `${AGENT_MOUNT}/egress.py`;

/** `docker run` of the helper that sets the route of a container: same network namespace, the only one to hold NET_ADMIN, nothing of the account in it; never an image fetched from a registry. */
export const routeArgs = (containerId: string, image: string): string[] => [
  "run",
  "--rm",
  "--pull=never",
  `--network=container:${containerId}`,
  "--label=elpis.role=egress-route",
  "--cap-drop=ALL",
  "--cap-add=NET_ADMIN",
  "--security-opt=no-new-privileges:true",
  "--read-only",
  "--tmpfs=/run",
  "--memory=64m",
  "--pids-limit=16",
  "--log-driver=none",
  "--user=0:0",
  `--volume=${agentDir()}:${AGENT_MOUNT}:ro`,
  "--entrypoint=/usr/bin/python3",
  image,
  ...["-I", "-S", EGRESS_SCRIPT, "route"],
];

/** `docker exec` of the forwarder: returns once it listens and the relay holds its connection. */
export const forwarderArgs = (containerId: string): string[] => [
  "exec",
  "--user",
  FORWARDER_USER,
  "--workdir",
  "/",
  containerId,
  ...["/usr/bin/python3", "-I", "-S", EGRESS_SCRIPT, "serve"],
];

/** Durations (ms); tests tune them. */
export const networkSettings = {
  /** A profile is read again after this time, and the open connections judged again. */
  liveMs: 15_000,
  /** Core silent: the last profile it gave holds this long, then no network. */
  silentMs: 10 * 60_000,
};

/** Id of the network profile of an account now; `null`: account refused, `undefined`: the core does not answer. */
export type ProfileSource = (userId: number) => Promise<string | null | undefined>;
/** Without a core to ask, no account has a network. */
let source: ProfileSource = async () => null;
export function setProfileSource(s: ProfileSource): void {
  source = s;
}

/** A destination its profile allows, asked for by a way out of a sandbox; `covered`: part of what the user already let through (a site its browser opened, a push). */
export interface AskedDestination {
  readonly host: string;
  readonly port: number;
  readonly local: boolean;
  readonly by: "shell" | "browser" | "git";
  readonly covered?: boolean;
}
/** The say of the user in the destinations of the sandboxes. */
export interface NetworkApproval {
  /** Something may have to be asked for this account. */
  asks(userId: number): boolean;
  /** The user, or their rules, let the sandbox join it. */
  approved(userId: number, d: AskedDestination): Promise<boolean>;
}
let approval: NetworkApproval = { asks: () => false, approved: async () => true };
export function setNetworkApproval(a: NetworkApproval): void {
  approval = a;
}
export const networkApproval = (): NetworkApproval => approval;

interface Reading {
  readonly at: number;
  /** Profile id and time of the core's last answer; `null` when it is too old. */
  readonly given: Promise<{ readonly id: string | null; readonly at: number } | null>;
}
const readings = new Map<number, Reading>();

async function read(userId: number, before: Reading | undefined): Reading["given"] {
  const id = await bestEffort("[sandbox] network profile of an account not read", () => source(userId));
  if (id !== undefined) return { id, at: performance.now() };
  const last = (await before?.given) ?? null;
  return last !== null && performance.now() - last.at < networkSettings.silentMs ? last : null;
}

const profileOf = (id: string | null | undefined): ProfilReseau =>
  typeof id === "string" ? profilParId(chargerConfigBac(), id) : closedProfile();

/** Network profile of an account as it is now, for its shell, its browser and its Git relay; closed for an account that is unknown or refused, or a core silent for too long. */
export async function liveProfile(userId: number): Promise<ProfilReseau> {
  if (userId <= 0) return closedProfile();
  let r = readings.get(userId);
  if (r === undefined || performance.now() - r.at >= networkSettings.liveMs)
    readings.set(userId, (r = { at: performance.now(), given: read(userId, r) }));
  return profileOf((await r.given)?.id);
}

/** The same without asking the core, unless it gave nothing the last time. */
async function lastProfile(userId: number): Promise<ProfilReseau> {
  const given = await readings.get(userId)?.given;
  return given ? profileOf(given.id) : liveProfile(userId);
}

/** Destinations of the sandboxes: the first connection to each written at once, the next ones counted over ten minutes; an account that tries too many is summed up. */
const destinations = creerAgregatAudit({
  fenetreMs: 10 * 60_000,
  maxCles: 8192,
  maxClesParSource: 256,
  maxClesParSourceEtAction: 128,
  maxClesParCompte: 256,
});
beforeAuditStop(() => destinations.vider());

/** Writes a destination asked by a sandbox, its browser included, in the security journal. */
export function reportEgress(userId: number, host: string, port: number | null, v: EgressOutcome): void {
  destinations.signaler(`${userId} ${host} ${port} ${v.ok}`, {
    userId,
    username: resolveUsername(userId),
    action: v.ok ? "sandbox.egress" : "sandbox.egress.denied",
    details: { host, ...(port === null ? {} : { port }), ...(v.ok ? {} : { reason: v.reason }) },
  });
}

interface Exit {
  readonly relay: ProxiedRelay;
  /** Puts the container on the network again if it still runs, for the programs in it; throws when Docker does not say. `null` once it is found stopped, until its next use. */
  again: (() => Promise<boolean>) | null;
  /** Passes of `sweepNetwork` that found it without its network. */
  missed: number;
}
const exits = new Map<number, Exit>();
const turns = new Map<number, Places>();

const hasNetwork = (p: ProfilReseau): boolean => p.mode !== "none";
const leadsOut = (relay: ProxiedRelay): boolean => relay.listening() && relay.served();

/** Puts a running container on the network of its account: relay listening on `file`, held by the proxy (started from `image`), then `setUp` (its route and its forwarder) unless it is served. */
export function connectNetwork(
  userId: number,
  file: string,
  image: string,
  setUp: () => Promise<void>,
  again: () => Promise<boolean>,
): Promise<void> {
  return inTurn(turns, userId, async () => {
    let exit = exits.get(userId);
    if (exit === undefined) {
      const ask = egressAsk(
        egressJudge(() => liveProfile(userId)),
        reportEgress.bind(null, userId),
        (host, port, local) => approval.approved(userId, { host, port, local, by: "shell" }),
      );
      exits.set(userId, (exit = { relay: proxiedRelay(userId, file, ask), again, missed: 0 }));
    }
    const { relay } = exit;
    exit.again = again;
    if (await networkInPlace(userId)) return;
    // The relay outlives this call: it must not carry its identity.
    if (!relay.listening()) await avecIdentite(null, () => relay.open(image));
    if (relay.served()) return;
    await setUp();
    await relay.review(); // its answer comes after what the proxy says of the forwarder
  });
}

/** False when the container of an account lacks the network its profile gives. */
export async function networkInPlace(userId: number): Promise<boolean> {
  const relay = exits.get(userId)?.relay;
  return relay === undefined || leadsOut(relay) || !hasNetwork(await liveProfile(userId));
}

/** Profile of an account changed: read again now and applied to its open connections. */
export async function reviewNetwork(userId: number): Promise<void> {
  readings.delete(userId);
  await liveProfile(userId); // read even when nothing is open: it holds if the core falls silent next
  await exits.get(userId)?.relay.review();
}

/** Container that lacks its network put back on it at the 1st, 2nd, 4th, 8th… pass that finds it so. */
async function putBack(userId: number, exit: Exit): Promise<void> {
  const { again, relay } = exit;
  if (again !== null && !leadsOut(relay) && hasNetwork(await lastProfile(userId))) {
    exit.missed += 1;
    if (!Number.isInteger(Math.log2(exit.missed))) return;
    exit.again = null;
    const said = await bestEffort("[sandbox] sandbox without network not looked at", again);
    if (said === undefined) exit.again ??= again;
  }
  if (leadsOut(relay)) exit.missed = 0;
}

/** What nothing announces (config.json, account deleted, core silent, forwarder killed): open connections judged again, then the containers that lack their network put back on it, a few at a time: one that hangs does not hold up the others; an account at rest costs next to nothing. */
export async function sweepNetwork(): Promise<void> {
  await inParallel([...exits.values()], 4, ({ relay }) =>
    bestEffort("[sandbox] open connections not judged again", () => relay.review()),
  );
  await inParallel([...exits], 4, ([userId, exit]) =>
    bestEffort("[sandbox] network not put back", () => putBack(userId, exit)),
  );
}

/** Every relay closed, with the proxy (shutdown). */
export function closeNetwork(): void {
  stopProxy();
  exits.clear();
  readings.clear();
}
