# Installing an offline server

The server needs no internet access: everything comes from a package prepared
on a connected machine with the **same architecture** and the **same Python
version** as the server.

On the connected machine, at the wanted version:

```bash
git checkout <tag>
./make_release.sh [--zip] [--no-sandbox] [--no-browser] [--with-sources] [--sign]
```

`make_release.sh` writes `dist/elpis-offline-<version>-<arch>.tar` (`.zip` with
`--zip`), for a new installation or an upgrade. It needs the whole git history (a clone
without `--depth`). In the package:

- `upgrade.sh`: upgrades an installation, from 0.3.0 or any later version;
- `code/`: the code (an archive, and the git history);
- `apt/`: the fonts of the Office pages. The other OS packages, Caddy included, come
  through apt from the LAN mirror or the OS media;
- `wheels/`, `sandbox/`, `browser/`: Python wheels, sandbox image, browser (npm
  dependencies, the Chromium headless shell and ffmpeg, about 120 MB);
- `node/`: the Node.js runtime, namely the official archive from nodejs.org
  (SHA-256 sum from the signed `SHASUMS256.txt`, pinned in
  `deploy/node/node.env`) **without npm, npx or corepack**. Its fingerprint
  (`NODE_RUNTIME_SHA256_<arch>`, computed by `deploy/node/runtime.sh` over its
  files) is pinned too: another runtime is refused at installation and
  reported by `./elpis doctor`;
- `core/`: the bundle built with this same Node for this architecture
  (`main.mjs`, `exploitation.mjs`, the image thread `pixels.mjs`, the chunks
  they share and the libwebp WebAssembly codecs in `webp/`), then started
  once on a temporary database (native module loaded, `/api/health`, clean
  shutdown) before entering the package;
- `toolhost/`: the bundle of the tool host, built for this architecture and
  checked too;
- `web/`: the built interface.

`MANIFEST.txt` gives the sum of each file. The package also contains, for
redistribution:

- at its root, `LICENSE`, `NOTICE`, `THIRD_PARTY_NOTICES.md`, `LICENSES/` and `THIRD_PARTY_LICENSES/`:
  the `.tar` that circulates without the sources archive keeps its notices;
- `wheels/LICENCES-PYTHON.txt`: name, version, license and license texts of
  each wheel, read from its `*.dist-info`;
- `sbom/`: CycloneDX JSON SBOMs, `npm.cdx.json` (`npm sbom`, without
  development dependencies), `python.cdx.json` (wheels, with their SHA-256;
  plus `python-requirements.cdx.json` if `cyclonedx-py` is installed) and
  `sandbox.cdx.json` (sandbox image, by `syft` if installed, otherwise the
  step is skipped with a message). These files appear in `MANIFEST.txt`;
- `sandbox/SOURCES.txt` (the image's Debian packages by `dpkg-query -W`,
  exact version and source archive of hadolint, upx and radare2) and
  `sandbox/OFFRE-SOURCES.txt` (written offer to provide the corresponding
  source for three years). These components are under GPL or LGPL: they bind
  only whoever **redistributes** the package to a third party.

`--with-sources` also downloads the source archives of hadolint, upx and
radare2 into `sandbox/sources/`. The sources of the image's Debian packages
cannot be downloaded this way (`apt-get source` needs a Debian system and its
source repositories): get them from https://snapshot.debian.org, at the
version in `sandbox/SOURCES.txt`, or keep the written offer. The voice bundle
(`deploy/voice/fetch_offline.sh --with-sources`) does the same for piper-tts
(GPL): `SOURCES-GPL.txt`, `OFFRE-SOURCES.txt` and `sources/`.

`--sign` writes a detached GPG signature (`gpg --detach-sign --armor`) of
`MANIFEST.txt` (stored in the package) and of the `.tar`: `MANIFEST.txt.asc`
and `elpis-offline-<version>-<arch>.tar.asc`. The key is the one in the
`ELPIS_SIGN_KEY` variable (fingerprint or ID); without `gpg`, without the
variable or without this secret key, the script stops before building. To
verify, after importing the maintainer's public key:

```bash
gpg --verify elpis-offline-<version>-<arch>.tar.asc elpis-offline-<version>-<arch>.tar
# extracted package: manifest signature, then the sum of each file
(cd elpis-offline-<version>-<arch> && gpg --verify MANIFEST.txt.asc MANIFEST.txt \
  && sed -n '/^[0-9a-f]\{64\}  /p' MANIFEST.txt | sha256sum -c --quiet -)
```

On the server, from the account that will run Elpis (`sudo` is requested for
the services):

```bash
tar -xf elpis-offline-<version>-<arch>.tar     # or: unzip elpis-offline-<version>-<arch>.zip
mkdir elpis && tar -xzf elpis-offline-<version>-<arch>/code/elpis.tar.gz -C elpis && cd elpis
./install.sh --offline ../elpis-offline-<version>-<arch> --standard
./elpis doctor
```

To upgrade an existing installation instead, see [Upgrading](upgrading.md).

`install.sh` installs the apt packages, Node.js in `node/`, then the bundle in
`apps/core/dist`. This bundle is refused if it was built for other sources than
this repository (fingerprint of the sources listed in `construction.json`) or
if its native module (better-sqlite3) does not load here. The application
account must be able to read the package folder. When run again, `install.sh`
redoes only what is missing.

Without `--offline`, the official archive is downloaded (same sum) then
stripped the same way (same fingerprint), and the core is built in place
(`npm ci`, `npm run build`) with the network, using the npm from this archive,
kept only for the duration of the build. The core requires Node.js 24.x, 24.9
at least; `ELPIS_NODE=<path>` (in `.env`) points to another one than `node/`.

The charts cache (`CHART_CACHE_DIR`, `user_db/run/charts` by default) is
written by the core and read back by the tool host: `./elpis` sets the same
value for these services. Keep it out of `/tmp`: each unit has its own
(`PrivateTmp`). A value set in `.env` applies to all.

## Certificate authorities (internal PKI)

`./elpis` starts the core with `--use-system-ca`: its outgoing HTTPS calls
(MCP client, relays) recognize Node.js's embedded store and the system's,
read the way OpenSSL does: the `SSL_CERT_FILE` file (by default
`/etc/ssl/cert.pem`) and the `SSL_CERT_DIR` folder (just one; by default
`/etc/ssl/certs`). The inference engine client takes `SSL_CERT_FILE` alone,
otherwise `SSL_CERT_DIR` (hashed names; an `a:b` list is still read, but
reported in the log), otherwise this same default store. On the Python side,
the probes of `./elpis configure` (standard library) read both variables the
way OpenSSL does. Both variables come from `.env`, read by `./elpis` and by the
systemd units. For all these clients to see the same authorities, set
`SSL_CERT_FILE`, or a single `SSL_CERT_DIR` folder with hashed names
(`openssl rehash <folder>`).

`./elpis configure` sets `SSL_CERT_FILE` there to the system store
(`/etc/ssl/certs/ca-certificates.crt`, which contains the internal CA once
added by `update-ca-certificates`), unless `.env` already sets one of the two
variables. `--ca-file <PEM file>` points to another authority; `--ca-file
aucun` goes back to the default stores. `./elpis doctor` checks the file or
folder it points to, and reports a list of folders.
