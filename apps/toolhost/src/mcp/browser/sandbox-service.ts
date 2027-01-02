// SPDX-License-Identifier: MIT
/** apps/toolhost/src/mcp/browser/sandbox-service.ts — browser in an account's sandbox: service started at the first pw_* tool (sandbox token, authority certificate), the account's secret relay on the host, bindings of the secrets in use; an unavailable sandbox is told to the model with the fix. */
import { randomBytes } from "node:crypto";
import {
  closeSync,
  constants,
  fstatSync,
  lstatSync,
  mkdirSync,
  chmodSync,
  openSync,
  readFileSync,
} from "node:fs";

import { browserMounts, LaunchError, liveProfile, networkApproval, reportEgress } from "@elpis/sandbox";
import type { EtatBac, ProfilReseau, UserSandbox } from "@elpis/sandbox";
import type { EgressOutcome } from "@elpis/sandbox/shared";
import { ecrireSecret, errorMessage, isErrno, journalDe, warnThrottled } from "@elpis/common";
import { configFile } from "@elpis/config";
import {
  authorityNeedsRenewal,
  loadAuthority,
  sandboxBrowserPaths,
  browserTokensDir,
  sandboxToken,
  browserJudge,
  BrowserRelay,
  serviceRequest,
  browserService,
} from "@elpis/browser";
import type { Authority, RelayJudge, RelayBinding, BrowserService } from "@elpis/browser";

import type { AgentClient } from "../../files";
import { toolAccountSandbox } from "../space";
import { takeOverFormerData } from "./saved-states";
import { redactedCause } from "../../redacted-cause";
import { bestEffortQuiet } from "../../best-effort";

const log = (): ReturnType<typeof journalDe> => journalDe("browser");

/** Start timings; tests tune them. */
export const browserTimings = {
  /** Wait for the service after its launch (ms). */
  startMs: 45_000,
  /** Probe interval during that wait (ms). */
  probeMs: 50,
  /** Account activity pushed to the sandbox at most once per period (ms). */
  activityMs: 60_000,
  /** Relay of an account without call is released after its service stops for inactivity, plus this margin (ms). */
  idleMarginMs: 60_000,
  /** Period of the sweep of idle relays (ms). */
  sweepMs: 60_000,
};

/** Test overrides: judge of the relay destinations, authority (else the instance's), an account's already reachable service (no sandbox nor relay started). */
export const browserOverrides: {
  judge: ((username: string) => RelayJudge) | null;
  authority: Authority | null;
  upstreamCa: readonly string[] | null;
  service: ((username: string) => BrowserService) | null;
} = { judge: null, authority: null, upstreamCa: null, service: null };

interface AccountState {
  relay: BrowserRelay | null;
  sandbox: UserSandbox | null;
  /** What the open connections were judged under (`judgedUnder`), `""` before the first one, `"-"` when it changed among them. */
  network: string;
  /** Judge of the destinations, shared by the relay and the tool that is given an address (one name resolution for both). */
  readonly judge: RelayJudge;
  /** Hosts joined since the browser was last started, `internet <host>` or `local <host>`: `true` for a site the user let open, `false` for what a page loaded. */
  readonly visited: Map<string, boolean>;
  /** Service of the last launch and token of its relay. */
  tokens: { service: BrowserService; relay: string } | null;
  starting: Promise<BrowserService> | null;
  activity: number;
  /** Last pw_* tool of the account (ms). */
  lastCall: number;
}

const states = new Map<string, AccountState>();
let authority: Authority | null = null;

/** What the tool returns when the browser cannot serve: never the mechanism; the cause goes to the host log, where the administrator reads it. */
const UNAVAILABLE = "The browser is not available on this Elpis server.";
const FIX_ADMIN = "Tell the user to ask their administrator.";
const FIX_RETRY = "Retry once; if it fails again, tell the user to ask their administrator.";

/** Browser failure of the sandbox, returned to the model by the tool with its fix. */
export class BrowserUnavailable extends Error {
  override readonly name = "BrowserUnavailable";
  readonly fix: string;

  constructor(message: string, fix = FIX_RETRY) {
    super(message);
    this.fix = fix;
  }
}

/** Failed start of an account's browser; the failure detail goes to the host log. */
export function notStarted(username: string, failure: unknown): BrowserUnavailable {
  log().warn(`[browser] ${username}: not started: ${errorMessage(failure)}`);
  return new BrowserUnavailable("The browser of your sandbox could not be started.");
}

/** Browser unavailable for a cause the administrator fixes: logged, never returned to the tool. */
function unavailable(username: string, cause: string): BrowserUnavailable {
  log().warn(`[browser] ${username}: unavailable: ${cause} (./elpis doctor)`);
  return new BrowserUnavailable(UNAVAILABLE, FIX_ADMIN);
}

/** Sandbox that does not start: Docker absent or stopped, image absent (probed), else the failure detail. */
export async function sandboxUnavailable(sb: UserSandbox, failure: unknown): Promise<BrowserUnavailable> {
  if (failure instanceof LaunchError || !(await sb.daemonReachable())[0])
    return unavailable(sb.username, "Docker is absent or stopped");
  const [image] = await sb.cli.call(["image", "inspect", sb.cfg.image], { timeoutS: 10 });
  if (image !== 0)
    return unavailable(
      sb.username,
      `image ${sb.cfg.image} missing (./install.sh --sandbox build, or deploy/docker/sandbox/load_image.sh)`,
    );
  return notStarted(sb.username, failure ?? "sandbox stopped");
}

/** What decides the destinations of a browser: the network profile and the allowlist of the local network. */
const judgedUnder = (profile: ProfilReseau): string =>
  JSON.stringify([profile, configFile().browser.url_allowlist]);

function stateOf(username: string): AccountState {
  const known = states.get(username);
  if (known !== undefined) return known;
  const e: AccountState = {
    relay: null,
    sandbox: null,
    network: "",
    judge: browserJudge(async () => {
      const profile = await liveProfile(e.sandbox?.userId ?? 0);
      const now = judgedUnder(profile);
      e.network = e.network === "" || e.network === now ? now : "-";
      return profile;
    }),
    visited: new Map(),
    tokens: null,
    starting: null,
    activity: 0,
    lastCall: Date.now(),
  };
  states.set(username, e);
  return e;
}

/** Judge of the destinations that an account's browser may reach. */
export const accountJudge = (username: string): RelayJudge =>
  browserOverrides.judge?.(username) ?? stateOf(username).judge;

/** Writes a destination that an account's browser asks for in the security journal. */
export function reportVisit(username: string, host: string, port: number, v: EgressOutcome): void {
  reportEgress(stateOf(username).sandbox?.userId ?? 0, host, port, v);
}

/** Who asks for a destination: the agent, by its address (`address`) or to act on its page (`page`); a page, as the content of a site or for code of the agent (`script`). */
type Asking = "address" | "page" | "content" | "script";
/** Hosts a visit remembers; beyond, only the sites let open stay. */
const VISITED_MAX = 2000;

/** Some connections of an account's browser may have to be asked about. */
export const browserAsks = (username: string): boolean =>
  networkApproval().asks(stateOf(username).sandbox?.userId ?? 0);

/** Whether the user lets an account's browser join a destination its judge allows. A site they let open comes with what it loads from the internet; the local network, a site reached by a link and what the agent's own code asks for are each asked. */
export async function visitApproved(
  username: string,
  host: string,
  port: number,
  local: boolean,
  asking: Asking,
): Promise<boolean> {
  const { sandbox, visited } = stateOf(username);
  const site = `${local ? "local" : "internet"} ${host.replace(/^www\./u, "")}`;
  const known = visited.get(site);
  // What the page of a site let open asks for still goes through the relay.
  if (asking === "page" && known === true) return true;
  const opens = asking === "address" || asking === "page";
  const inSite = asking === "content" && !local && [...visited.values()].includes(true);
  const covered = !opens && (known !== undefined || inSite);
  const d = { host, port, local, by: "browser", covered } as const;
  if (!(await networkApproval().approved(sandbox?.userId ?? 0, d))) return false;
  if (visited.size >= VISITED_MAX) for (const [s, open] of visited) if (!open) visited.delete(s);
  visited.set(site, opens || known === true);
  return true;
}

/** Sites the user let an account's browser open, without `www.`. */
export const sitesOpen = (username: string): string[] =>
  [...stateOf(username).visited].flatMap(([site, open]) => (open ? site.slice(site.indexOf(" ") + 1) : []));

/** Authority of the instance (loaded or created once per process, renewed when its term nears). */
export function instanceAuthority(): Authority {
  if (authority !== null && browserOverrides.authority === null && authorityNeedsRenewal(authority))
    authority = null;
  authority ??= browserOverrides.authority ?? loadAuthority();
  return authority;
}

/** Token file (0600) written in the host's private runtime folder (0700). */
function writeToken(file: string, token: string): void {
  const folder = browserTokensDir();
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  if (!lstatSync(folder).isDirectory()) throw new Error("runtime token directory is not a directory");
  chmodSync(folder, 0o700);
  ecrireSecret(file, Buffer.from(`${token}\n`), 0o600);
}

/** Writes the authority certificate in the sandbox's agent folder (where the sandbox writes) if missing or different, never following a link: read with O_NOFOLLOW|O_NONBLOCK (regular file only), replaced as 0644 (read by the sandbox accounts); true when it changed (rotation). */
export function writeCertificate(file: string, pem: string): boolean {
  let present = false;
  try {
    const fd = openSync(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    try {
      const st = fstatSync(fd);
      present = st.isFile();
      if (present && st.size === Buffer.byteLength(pem) && readFileSync(fd, "utf8") === pem) return false;
    } finally {
      closeSync(fd);
    }
  } catch (e) {
    // absent or a symlink is the normal case; anything else is traced, then the file is replaced anyway
    if (!isErrno(e, "ENOENT") && !isErrno(e, "ELOOP"))
      warnThrottled("browser: reading the installed certificate", redactedCause(e));
  }
  ecrireSecret(file, Buffer.from(pem), 0o644);
  return present;
}

/** Idle seconds before the sandbox service stops (`browser.sandbox_idle_minutes`, 15 by default). */
function idleSeconds(): number {
  return Math.max(1, Math.round(configFile().browser.sandbox_idle_minutes * 60));
}

/** Lifetime of a relay binding without call from the account: that of the sandbox service (it stops at the same term), extended at each pw_* tool. */
export function bindingLifetimeMs(): number {
  return idleSeconds() * 1000;
}

/** The account's relay, listening: opened with `token`, or again if another process took its socket. */
async function openRelay(e: AccountState, sb: UserSandbox, token: string): Promise<void> {
  const { username } = sb;
  if (e.relay?.listening()) return;
  if (e.relay !== null) return e.relay.open();
  e.relay = new BrowserRelay({
    socket: sb.relaySocket("browser-relay.sock"),
    token,
    judge: accountJudge(username),
    approve: (host, port, local, content) =>
      visitApproved(username, host, port, local, content ? "content" : "script"),
    report: (host, port, v) => reportVisit(username, host, port, v),
    authority: instanceAuthority(),
    journal: (m) => log().warn(`[relay ${username}] ${m}`),
    ...(browserOverrides.upstreamCa ? { upstreamCa: browserOverrides.upstreamCa } : {}),
  });
  await e.relay.open();
}

/** What answers on the account's socket: its service, told whether the account is asked about connections, one that refuses these tokens, or nothing. */
async function health(username: string, s: BrowserService): Promise<"up" | "refused" | "down"> {
  const r = await bestEffortQuiet(
    "browser: health probe",
    () => serviceRequest(s, `/health?asks=${browserAsks(username) ? 1 : 0}`, { delaiMs: 3_000 }),
    (e) => isErrno(e, "ENOENT") || isErrno(e, "ECONNREFUSED") || isErrno(e, "ECONNRESET"),
  );
  return r === undefined ? "down" : r.statut === 200 ? "up" : "refused";
}

/** Runs the account's sandbox service: container and certificate, then the service of the last launch (its tokens read back after a restart of this host), else a new one with fresh tokens, hence a fresh relay. */
async function ensureService(username: string, e: AccountState): Promise<BrowserService> {
  if (browserMounts() === null) throw unavailable(username, "browser service not installed or not built");
  const sb = await toolAccountSandbox(username);
  e.sandbox = sb;
  let st: EtatBac;
  try {
    st = await sb.ensureRunning();
  } catch (x) {
    throw await sandboxUnavailable(sb, x);
  }
  if (!st.running) throw await sandboxUnavailable(sb, null);
  const c = sandboxBrowserPaths(username);
  const rotation = writeCertificate(c.ca, instanceAuthority().certPem);
  const last = (e.tokens ??= { service: browserService(username), relay: sandboxToken(c.relayToken)[0] });
  let seen = await health(username, last.service);
  if (seen === "up" && !rotation && last.relay) {
    await openRelay(e, sb, last.relay);
    return last.service;
  }
  if (seen !== "down") await bestEffortQuiet("browser: stopping the browser service", () => sb.stopBrowser());
  for (let i = 0; i < 50 && seen !== "down"; i++) {
    await new Promise((ok) => setTimeout(ok, 100));
    seen = await health(username, last.service);
  }
  const token = randomBytes(32).toString("hex");
  const relay = randomBytes(32).toString("hex");
  e.relay?.close();
  e.relay = null;
  await openRelay(e, sb, relay);
  const t0 = performance.now();
  const [uid] = await Promise.all([
    sb.startBrowser(idleSeconds(), [token, relay]),
    bestEffortQuiet("browser: taking over the data kept in /work", () =>
      takeOverFormerData(sb.agent as AgentClient, username),
    ),
  ]);
  const service = { socket: c.socket, token, uid };
  e.tokens = { service, relay };
  e.visited.clear();
  // For this host once restarted, and for the readers that start nothing.
  writeToken(c.token, `${token}\n${uid}`);
  writeToken(c.relayToken, relay);
  for (const end = Date.now() + browserTimings.startMs; Date.now() < end;) {
    await new Promise((ok) => setTimeout(ok, browserTimings.probeMs));
    if ((await health(username, service)) !== "up") continue;
    log().info(
      `[browser] ${username}: service started in its sandbox (${Math.round(performance.now() - t0)} ms)`,
    );
    return service;
  }
  throw notStarted(username, `service not running in the sandbox (./elpis logs browser ${username})`);
}

/** The account's browser service in its sandbox, without starting it (captures); the tests' one when injected. */
export function readService(username: string): BrowserService {
  return browserOverrides.service?.(username) ?? browserService(username);
}

/** The account's browser service for a pw_* tool: sandbox, service and relay ensured, activity counted at the sandbox; `BrowserUnavailable` when the sandbox cannot serve. */
export async function accountService(username: string): Promise<BrowserService> {
  const injected = browserOverrides.service?.(username);
  if (injected !== undefined) return injected;
  const e = stateOf(username);
  e.lastCall = Date.now();
  scheduleSweep();
  e.starting ??= ensureService(username, e).finally(() => {
    e.starting = null;
  });
  const service = await e.starting;
  e.relay?.extend(bindingLifetimeMs());
  if (Date.now() - e.activity > browserTimings.activityMs) {
    e.activity = Date.now();
    e.sandbox?.markActivity();
  }
  return service;
}

/** Binds a secret in use to the account's relay (its origins are decrypted there); false without relay. */
export function bindToRelay(username: string, l: RelayBinding): boolean {
  const relay = relayOf(username);
  relay?.bind(l);
  return relay !== null;
}

/** The account's relay (arming a login, summary), `null` without relay. */
export function relayOf(username: string): BrowserRelay | null {
  return states.get(username)?.relay ?? null;
}

/** Forgets bindings of an account's relay. */
export function forgetAtRelay(username: string, ids: readonly string[]): void {
  const relay = relayOf(username);
  for (const id of ids) relay?.forget(id);
}

let sweepTimer: NodeJS.Timeout | null = null;

/** Starts the periodic sweep of idle relays while an account has a state. */
function scheduleSweep(): void {
  sweepTimer ??= setInterval(() => void sweepIdleRelays(), browserTimings.sweepMs);
  sweepTimer.unref();
}

/** Releases the relays of accounts without pw_* tool since their service stopped for inactivity (plus a margin): bindings forgotten, socket closed; returns the released accounts. */
export async function sweepIdleRelays(now = Date.now()): Promise<string[]> {
  const released: string[] = [];
  for (const [u, e] of [...states]) {
    if (e.starting !== null) continue;
    if (now - e.lastCall <= bindingLifetimeMs() + browserTimings.idleMarginMs) continue;
    states.delete(u);
    released.push(u);
    e.relay?.close();
    log().info(`[browser] ${u}: idle, secret relay released`);
  }
  if (states.size === 0 && sweepTimer !== null) {
    clearInterval(sweepTimer);
    sweepTimer = null;
  }
  return released;
}

/** Browsers whose destinations changed: their connections are cut, to open again under the new rule. */
export async function reviewBrowserNetworks(): Promise<void> {
  for (const e of [...states.values()].filter((s) => s.network !== "")) {
    const now = judgedUnder(await liveProfile(e.sandbox?.userId ?? 0));
    if (now === e.network) continue;
    e.network = now;
    e.relay?.cut();
  }
}

/** Tests: sets an account's relay and sandbox as after a start, last call at `lastCall`. */
export function setRelayForTests(
  username: string,
  relay: BrowserRelay,
  lastCall: number,
  sandbox: UserSandbox | null = null,
): void {
  Object.assign(stateOf(username), { relay, lastCall, sandbox });
}

/** Tests and shutdown: relays closed, states forgotten. */
export async function closeBrowserRelays(): Promise<void> {
  const all = [...states.values()];
  states.clear();
  authority = null;
  if (sweepTimer !== null) clearInterval(sweepTimer);
  sweepTimer = null;
  for (const e of all) e.relay?.close();
}
