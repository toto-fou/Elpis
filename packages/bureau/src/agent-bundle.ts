// SPDX-License-Identifier: MIT
/** packages/bureau/src/agent-bundle.ts — what the server hands to the LAN machines: the desktop agent's archive and its `install.sh` and `install.ps1` installers (shared_infra/desktop/routes.py). */
import { readdir, readFile, stat } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import { deflateRaw } from "node:zlib";

import { dateHeureLocale, ecrireZip, statIfPresent } from "@elpis/common";
import type { EntreeZipEcrite } from "@elpis/common";

const EXCLUDED_DIRS = new Set([
  ".venv",
  "venv",
  "__pycache__",
  ".git",
  ".pytest_cache",
  "node_modules",
  ".mypy_cache",
  ".ruff_cache",
]);
/** Secrets of an agent already started from this folder: never in the public archive. */
const EXCLUDED_FILES = new Set(["agent_token.txt", ".env"]);
const deflateRawAsync = promisify(deflateRaw);

/** The archive written after compressing off the event loop (libuv pool), the same bytes as `deflateRawSync`. */
async function zip(entries: EntreeZipEcrite[]): Promise<Buffer> {
  for (const e of entries) e.compresse = await deflateRawAsync(e.donnees);
  return ecrireZip(entries);
}

/** Python's `write(file, name)`: the date and mode of the file on disk. */
async function fileEntry(file: string, name: string): Promise<EntreeZipEcrite> {
  const [s, data] = await Promise.all([stat(file), readFile(file)]);
  return {
    nom: name,
    donnees: data,
    dateHeure: dateHeureLocale(s.mtimeMs),
    attributsExternes: (s.mode & 0xffff) << 16,
    stocke: false,
  };
}

/** A pruned `os.walk`: the files of a folder (no .pyc/.pyo, no secrets), relative, excluded folders and links to folders skipped. */
async function agentFiles(base: string, rel = ""): Promise<string[]> {
  const entries = await readdir(path.join(base, rel), { withFileTypes: true });
  const files: string[] = [];
  const dirs: string[] = [];
  for (const e of entries) {
    if (e.isSymbolicLink() && statIfPresent(path.join(base, rel, e.name))?.isDirectory()) continue;
    if (e.isDirectory()) {
      if (!EXCLUDED_DIRS.has(e.name)) dirs.push(e.name);
    } else if (!e.name.endsWith(".pyc") && !e.name.endsWith(".pyo") && !EXCLUDED_FILES.has(e.name))
      files.push(path.posix.join(rel, e.name));
  }
  for (const d of dirs) files.push(...(await agentFiles(base, path.posix.join(rel, d))));
  return files;
}

/** `/api/desktop/agent-bundle`: the sources of `desktop-agent/` zipped (generic code, no secret); `null` when the folder is missing. */
export async function agentArchive(root: string): Promise<Buffer | null> {
  const base = path.join(root, "desktop-agent");
  if (!statIfPresent(base)?.isDirectory()) return null;
  const entries: EntreeZipEcrite[] = [];
  for (const rel of await agentFiles(base))
    entries.push(await fileEntry(path.join(base, rel), `desktop-agent/${rel}`));
  return zip(entries);
}

/** The `install.sh` template of routes.py (base as `__BASE__`), second source of the CA under `/api/desktop`. */
export const SHELL_INSTALLER_TEMPLATE = `#!/usr/bin/env bash
set -euo pipefail
# desktop-agent installer, served by __BASE__ (local network, no authentication).
BASE="__BASE__"
DIR="\${DESKTOP_AGENT_DIR:-$PWD/desktop-agent}"
TMP="$(mktemp -d)"; trap 'rm -rf "$TMP"' EXIT
# HTTPS (Caddy in front, self-signed LAN certificate): normal check, then the local CA, then -k.
# TWO sources for the CA: Caddy publishes it in clear on :80, but that path is missing from a direct https
# deployment (or when :80 is filtered), so the application also serves it on /api/desktop/ca.crt.
CURL_TLS=""
if [ "\${BASE#https://}" != "$BASE" ]; then
  HOST="\${BASE#https://}"; HOST="\${HOST%%[:/]*}"
  if curl -fsS -m 5 --head "$BASE/api/desktop/install.sh" >/dev/null 2>&1; then
    :      # certificate already trusted by this computer (CA installed): nothing to do
  else
    for CA_URL in "http://$HOST/ca.crt" "$BASE/api/desktop/ca.crt"; do
      if curl -fsSk -m 5 "$CA_URL" -o "$TMP/ca.crt" 2>/dev/null \\
         && grep -q 'BEGIN CERTIFICATE' "$TMP/ca.crt" 2>/dev/null \\
         && curl -fsS -m 5 --cacert "$TMP/ca.crt" --head "$BASE/api/desktop/install.sh" >/dev/null 2>&1; then
        CURL_TLS="--cacert $TMP/ca.crt"
        echo "Local CA fetched ($CA_URL): https download verified."
        break
      fi
    done
    if [ -z "$CURL_TLS" ]; then
      CURL_TLS="-k"
      echo "WARNING: the https certificate cannot be verified, unverified download (-k)."
      echo "  Install the application's CA on this computer ($BASE/api/desktop/ca.crt) to fix this."
    fi
  fi
fi
echo "-> Downloading the agent from $BASE ..."
curl -fSL $CURL_TLS "$BASE/api/desktop/agent-bundle" -o "$TMP/desktop-agent.zip"
PARENT="$(dirname "$DIR")"; mkdir -p "$PARENT"
rm -rf "$DIR"
python3 -c "import zipfile,sys; zipfile.ZipFile(sys.argv[1]).extractall(sys.argv[2])" "$TMP/desktop-agent.zip" "$PARENT"
cd "$DIR"
chmod +x install_agent.sh 2>/dev/null || true
# Hands over to the bundled installer: venv and dependencies (OFFLINE with bundled wheels), then the start at
# sign-in. Piped => non-interactive (DESKTOP_SERVICE=1 = service).
exec bash install_agent.sh
`;

/** HTTPS probes sent as GET: the Python app refused HEAD (405), so its probe always fell back to the unverified mode. */
function getProbes(template: string, head: string, get: string, expected: number): string {
  const parts = template.split(head);
  if (parts.length !== expected + 1 || template.includes(get))
    throw new Error(`installer template: ${expected} "${head}" probes expected`);
  return parts.join(get);
}

/** The `install.ps1` template copied byte for byte from routes.py (base as `__BASE__`), all ASCII: PowerShell 5.1 reads scripts without a BOM as ANSI. */
export const POWERSHELL_INSTALLER_TEMPLATE = `# desktop-agent installer, served by __BASE__ (local network, no authentication).
$ErrorActionPreference = 'Stop'
$Base = '__BASE__'
# HTTPS (Caddy in front, self-signed LAN certificate): when the check fails, it is turned off
# FOR THIS SCRIPT (PS7: SkipCertificateCheck; PS5.1: callback).
if ($Base -like 'https://*') {
  if ($PSVersionTable.PSVersion.Major -lt 6) {
    # .NET Framework may start WITHOUT TLS 1.2 while Caddy requires TLS >= 1.2
    # ("The underlying connection was closed"): added BEFORE any call.
    # 3072 = Tls12 (as a number: the enum is missing from old .NET versions).
    [System.Net.ServicePointManager]::SecurityProtocol = [System.Net.ServicePointManager]::SecurityProtocol -bor 3072
  }
  try { Invoke-WebRequest -UseBasicParsing -Method Head -Uri "$Base/api/desktop/install.ps1" -TimeoutSec 5 | Out-Null }
  catch {
    if ($PSVersionTable.PSVersion.Major -ge 6) {
      $PSDefaultParameterValues['Invoke-WebRequest:SkipCertificateCheck'] = $true
    } else {
      # NO { $true } scriptblock: .NET may run the callback on a thread WITHOUT a PowerShell
      # runspace, which aborts the handshake ("The underlying connection was closed").
      # A COMPILED C# callback (Add-Type) is thread-safe.
      if (-not ('ElpisTrustAll' -as [type])) {
        Add-Type 'using System.Net;public class ElpisTrustAll{public static void Go(){ServicePointManager.ServerCertificateValidationCallback=delegate{return true;};}}'
      }
      [ElpisTrustAll]::Go()
    }
    Write-Host "The https certificate cannot be verified (local CA): check turned off for this script."
  }
}
$Dir = if ($env:DESKTOP_AGENT_DIR) { $env:DESKTOP_AGENT_DIR } else { Join-Path $PWD 'desktop-agent' }
$Parent = Split-Path -Parent $Dir
$Tmp = (New-Item -ItemType Directory -Force -Path (Join-Path $env:TEMP ('desktop-agent-' + [guid]::NewGuid()))).FullName
$Zip = Join-Path $Tmp 'desktop-agent.zip'
Write-Host "-> Downloading the agent from $Base ..."
Invoke-WebRequest -UseBasicParsing -Uri "$Base/api/desktop/agent-bundle" -OutFile $Zip
if (Test-Path $Dir) { Remove-Item -Recurse -Force $Dir }
Expand-Archive -Force -Path $Zip -DestinationPath $Parent
Set-Location $Dir
# Hands over to the bundled installer (standalone Python, real offline venv through run.ps1,
# start at sign-in). Afterwards: double-click run.bat.
& powershell -ExecutionPolicy Bypass -File "$Dir\\install_agent.ps1"
`;

const SHELL_INSTALLER = getProbes(SHELL_INSTALLER_TEMPLATE, '--head "', '-o /dev/null "', 2);
const POWERSHELL_INSTALLER = getProbes(
  POWERSHELL_INSTALLER_TEMPLATE,
  "-Method Head -Uri",
  "-Method Get -Uri",
  1,
);

/** `install.sh` served to a machine without a session: downloads the agent from `base` (a validated Host); HTTPS probes as GET. */
export function installSh(base: string): string {
  return SHELL_INSTALLER.replaceAll("__BASE__", () => base);
}

/** `install.ps1` served to a Windows machine without a session; HTTPS probes as GET. */
export function installPs1(base: string): string {
  return POWERSHELL_INSTALLER.replaceAll("__BASE__", () => base);
}
