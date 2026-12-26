# README demo

Records the presentation shown by the READMEs, in each language, with no GPU and no real data: an isolated
instance (root `.instance/`, ports 38001, 38765 and 38080) answers through a fake engine that replays the
scenario in `scenes/presentation.mts`, Chromium runs in an Xvfb screen and ffmpeg films losslessly.
`--lang` sets the language of the instance and of the scenario: `en` by default, or `fr`.

```sh
npm run build                              # at the root: core, tool host and interface
cd tools/demo && npm ci
npx playwright-core install chromium       # the full Chromium, if Playwright 1.64's is missing
sudo npx playwright-core install-deps chromium   # its system libraries and Xvfb
node record.mts --lang=en                  # → out/presentation.en.gif, .mp4 and .png
node record.mts --lang=fr                  # → out/presentation.fr.gif, .mp4 and .png
cp out/presentation.en.gif ../../docs/media/elpis-demo.gif      # README.md
cp out/presentation.fr.gif ../../docs/media/elpis-demo-fr.gif   # README_FR.md
```

The texts of the scenario are in the scene, in each language; the buttons it clicks are found by their
label, read from the catalogues (`language.mts`).

Prerequisites: Docker and the `elpis/sandbox` image, `Xvfb`, `ffmpeg`, and the full Chromium with its system
libraries: the recorder opens a window, while `install.sh` only installs the headless shell of the browser
service (`services/browser/`) and what it loads. Likewise, performance baselines measured with the
full Chromium are not comparable with runs on the headless shell. The demo sandbox belongs only to the
`alex` account (id 4242, container `elpis-sb-alex`), deleted at the end; no other container is touched.
A busy machine gives a choppy capture: record on an idle machine.
