#!/usr/bin/env bash
# SPDX-License-Identifier: MIT
# Downloads ahead of time (ONCE, with internet, ON THE SERVER) everything needed
# for a fully OFFLINE deployment of desktop-agent on a VM without internet:
#
#   • Windows (main target):
#       - a COMPLETE, relocatable Python (python-build-standalone which, unlike the
#         "embeddable" one, ships `venv` + `pip` + `ensurepip`) → python-win/;
#       - ALL cp311/win_amd64 wheels, including `pyautogui` & its permissive
#         dependencies (no mouseinfo/pymsgbox, GPL): pure Python but NO published
#         wheel → universal wheels (`py3-none-any`, valid on Windows) are BUILT
#         here, with internet.
#   • Linux (best effort): cp311 manylinux wheels (AT-SPI stays a system package).
#
# These artifacts go into the client bundle that gets downloaded. The VM then installs
# WITHOUT internet: run.bat → real offline venv from wheels/.
#
#   DESKTOP_PYVER     : Python version the wheels target       (default 3.11)
#   DESKTOP_PBS_TAG   : python-build-standalone release tag    (default 20260610)
#   DESKTOP_PBS_PYFULL: exact standalone Python version        (default 3.11.15)
#   DESKTOP_PBS_URL   : full URL (override) of the Windows standalone archive
set -euo pipefail
cd "$(dirname "$0")"

PYVER="${DESKTOP_PYVER:-3.11}"
PBS_TAG="${DESKTOP_PBS_TAG:-20260610}"
PBS_PYFULL="${DESKTOP_PBS_PYFULL:-3.11.15}"
PBS_URL="${DESKTOP_PBS_URL:-https://github.com/astral-sh/python-build-standalone/releases/download/${PBS_TAG}/cpython-${PBS_PYFULL}+${PBS_TAG}-x86_64-pc-windows-msvc-install_only.tar.gz}"
PIP="${PIP:-python3 -m pip}"

# DIRECT packages; pip resolves the transitive ones from the same folder at install.
# Binary (they have win_amd64 wheels). comtypes/pywin32 = win32-only deps of
# pywinauto, SKIPPED in a cross download (sys_platform markers) → FORCED here.
WIN_BINARY=(fastapi uvicorn Pillow mss pywinauto comtypes pywin32 colorama)
# Pure Python with NO published wheel: pyautogui + its PERMISSIVE dependencies.
# pyautogui is installed with --no-deps (requirements-*-nodeps.txt): mouseinfo and
# pymsgbox (GPL-3.0, optional imports) are neither built nor shipped.
WIN_PUREPY=(pyautogui==0.9.54 pyscreeze==1.0.1 pygetwindow==0.0.9 pyrect==0.2.0 pytweening==1.2.0 pyperclip==1.11.0)
LINUX_PKGS=(fastapi "uvicorn[standard]" Pillow mss python-xlib)
# Linux: python-xlib (LGPL-2.1+, published wheel) replaces python3-Xlib (GPL-2.0).
LINUX_PUREPY=(pyautogui==0.9.54 pyscreeze==1.0.1 pytweening==1.2.0 pyperclip==1.11.0)

echo "==> Windows wheels (cp${PYVER//./}/win_amd64) → wheels/windows ..."
rm -rf wheels/windows && mkdir -p wheels/windows
$PIP download --only-binary=:all: --platform win_amd64 \
    --python-version "$PYVER" --implementation cp -d wheels/windows "${WIN_BINARY[@]}"
# Build the pure-Python wheels HERE (with internet) → installable offline later.
$PIP wheel --no-deps -w wheels/windows "${WIN_PUREPY[@]}"
echo "    $(ls wheels/windows | wc -l) wheels ready."

# Self-check: is the transitive CLOSURE (markers evaluated for Windows cp311)
# complete? Fail at build time rather than ship a bundle that breaks offline.
echo "==> Checking the offline closure for Windows ..."
python3 - <<'PYCHK' || { echo "[X] INCOMPLETE Windows closure → add the package(s) above to WIN_BINARY/WIN_PUREPY."; exit 1; }
import glob, zipfile, sys
try:
    from packaging.requirements import Requirement
    from packaging.utils import canonicalize_name
except Exception:
    print("    (packaging is missing — check skipped)"); sys.exit(0)
WIN = {'os_name':'nt','sys_platform':'win32','platform_system':'Windows','platform_machine':'AMD64',
       'platform_release':'10','python_version':'3.11','python_full_version':'3.11.15',
       'platform_python_implementation':'CPython','implementation_name':'cpython','implementation_version':'3.11.15'}
present, metas = {}, {}
for whl in glob.glob('wheels/windows/*.whl'):
    z = zipfile.ZipFile(whl); m = [n for n in z.namelist() if n.endswith('.dist-info/METADATA')][0]
    md = z.read(m).decode('utf-8', 'replace')
    nm = canonicalize_name(m.split('.dist-info')[0].rsplit('/', 1)[-1].rsplit('-', 1)[0])
    present[nm] = 1
    metas[nm] = [l[14:].strip() for l in md.splitlines() if l.startswith('Requires-Dist:')]
ROOTS = ['fastapi','uvicorn','Pillow','mss','pywinauto','pyscreeze','pytweening','pygetwindow','pyrect','pyperclip']
NODEPS = ['pyautogui']          # installed with --no-deps: its Requires-Dist (GPL) are NOT followed
GPL = {'mouseinfo', 'pymsgbox', 'python3-xlib'}
bad = sorted(n for n in present if n in GPL)
if bad: print("    GPL in wheels/windows:", bad); sys.exit(1)
seen, missing, stack = set(NODEPS), [n for n in NODEPS if n not in present], [canonicalize_name(r) for r in ROOTS]
while stack:
    n = stack.pop()
    if n in seen: continue
    seen.add(n)
    if n not in present: missing.append(n); continue
    for rd in metas.get(n, []):
        try: req = Requirement(rd)
        except Exception: continue
        if req.marker and not req.marker.evaluate({**WIN, 'extra': ''}): continue
        stack.append(canonicalize_name(req.name))
if missing: print("    MISSING:", sorted(set(missing))); sys.exit(1)
print("    [OK] %d packages, complete transitive closure." % len(seen))
PYCHK

echo "==> Embedded Windows Python ($PBS_PYFULL, full standalone + venv) → python-win/ ..."
rm -rf python-win && mkdir -p python-win
if curl -fSL --retry 3 "$PBS_URL" -o python-win/python-standalone.tar.gz; then
    echo "    OK ($(du -h python-win/python-standalone.tar.gz | cut -f1)) — extracted by run.ps1 on the first run."
else
    echo "[!] standalone Python not downloaded ($PBS_URL) → Windows will fall back to the system Python."
    rmdir python-win 2>/dev/null || true
fi

echo "==> Linux wheels (best effort; AT-SPI = system package) → wheels/linux ..."
rm -rf wheels/linux && mkdir -p wheels/linux
$PIP download --only-binary=:all: --platform manylinux2014_x86_64 \
    --python-version "$PYVER" --implementation cp -d wheels/linux "${LINUX_PKGS[@]}" \
  || echo "[!] some Linux wheels are missing (PyGObject = system package, expected)."
$PIP wheel --no-deps -w wheels/linux "${LINUX_PUREPY[@]}" \
  || echo "[!] pure-Python Linux wheels (pyautogui…) not built → no X11 input offline."

echo "[✓] Offline dependencies ready. Rebuild the bundle to include them."
