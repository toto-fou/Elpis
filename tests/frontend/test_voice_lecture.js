// SPDX-License-Identifier: MIT
// ============================================================
//  tests/frontend/test_voice_lecture.js
//
//  La file de lecture (features/voice/playback.ts) et la dictée du chat
//  (features/voice/voice.ts), pilotées par leurs portes d'entrée avec un faux
//  élément <audio> et un HttpClient sur un faux fetch. Couvre les défauts de l'audit du
//  2026-09-23 :
//    • un Stop pendant une phrase laissait la file morte à jamais
//      (``pause()`` ne déclenche pas ``ended``) ;
//    • un abandon de requête produisait deux toasts d'erreur ;
//    • les transcriptions revenaient dans le désordre ;
//    • une transcription en retard atterrissait dans un autre brouillon ;
//    • un double-clic ouvrait deux micros.
// ============================================================
"use strict";

const { t, ta, fin, assert } = require("./lib/harnais.js");
const Vue = require("vue");
const { HttpClient } = require("../../apps/frontend/src/platform/http/client.ts");
const { SessionManager } = require("../../apps/frontend/src/features/auth/session.ts");

// -- Faux <audio> : ``play()`` démarre, ``ended`` n'arrive que sur demande.
const lecteurs = [];
function FauxAudio() {
  this.paused = true;
  this.volume = 1;
  this.src = "";
  this.onended = null;
  this.onerror = null;
  lecteurs.push(this);
}
FauxAudio.prototype.play = function () {
  this.paused = false;
  return Promise.resolve();
};
FauxAudio.prototype.pause = function () {
  this.paused = true;
}; // ⚠ PAS de ``ended``
FauxAudio.prototype.finit = function () {
  this.paused = true;
  if (this.onended) this.onended();
};

// Les modules lisent ces globals à l'appel : on les pose avant de les exécuter.
globalThis.Audio = FauxAudio;
globalThis.URL.createObjectURL = function () {
  return "blob:essai";
};
globalThis.URL.revokeObjectURL = function () {};
globalThis.FormData = function () {
  this.append = function () {};
};
globalThis.document = {
  hidden: false,
  addEventListener() {},
  removeEventListener() {},
  getElementById() {
    return null;
  },
};

const { createVoicePlayer } = require("../../apps/frontend/src/features/voice/playback.ts");
const { createVoice } = require("../../apps/frontend/src/features/voice/voice.ts");

const attends = (ms) => new Promise((r) => setTimeout(r, ms || 0));
/** Waits until `cond()` holds, 2 s at most. */
async function jusqua(cond) {
  for (let i = 0; i < 400 && !cond(); i++) await attends(5);
}

(async () => {
  /** HttpClient sur un faux fetch : chaque appel reste en attente jusqu'à ``rends(i)``,
   *  et respecte l'abandon comme le vrai (rejet AbortError). */
  function fauxReseau() {
    const appels = [];
    function fetchFaux(url, init) {
      return new Promise(function (resolve, reject) {
        const appel = { url: url, opts: init, resolve: resolve, reject: reject };
        appels.push(appel);
        if (init && init.signal) {
          init.signal.addEventListener("abort", function () {
            const e = new Error("abandon");
            e.name = "AbortError";
            reject(e);
          });
        }
      });
    }
    const session = new SessionManager();
    session.open({ id: 1, username: "alice", is_admin: false, role: "user", avatar: null });
    function rends(i, corps) {
      appels[i].resolve(
        corps
          ? new Response(JSON.stringify(corps), {
              status: 200,
              headers: { "content-type": "application/json" },
            })
          : new Response(new Blob(["x"]), { status: 200 }),
      );
    }
    function rendsEchec(i, statut, corps) {
      appels[i].resolve(
        new Response(JSON.stringify(corps), {
          status: statut,
          headers: { "content-type": "application/json" },
        }),
      );
    }
    return {
      http: new HttpClient(session, fetchFaux),
      fetchFaux: fetchFaux,
      appels: appels,
      rends: rends,
      rendsEchec: rendsEchec,
    };
  }

  await ta("un Stop pendant une phrase ne laisse pas la file morte", async () => {
    const net = fauxReseau();
    const erreurs = [];
    const p = createVoicePlayer({ http: net.http, onError: (m) => erreurs.push(m) });
    const avant = lecteurs.length;
    p.enqueue("Première phrase.", false);
    await jusqua(() => net.appels.length > 0);
    net.rends(0);
    await jusqua(() => lecteurs.length > avant && !lecteurs[lecteurs.length - 1].paused);
    const audio = lecteurs[lecteurs.length - 1];
    assert.equal(audio && audio.paused, false, "la première phrase devait jouer");
    p.stop();
    await attends(120); // fondu de 60 ms
    const appels = net.appels.length;
    p.enqueue("Après le stop.", false);
    await jusqua(() => net.appels.length > appels);
    net.rends(net.appels.length - 1);
    await jusqua(() => !audio.paused);
    assert.equal(audio.paused, false, "plus rien ne se lit après un Stop");
    assert.deepEqual(erreurs, []);
  });

  await ta("abandonner une requête n'affiche aucune erreur et ne vide pas la file suivante", async () => {
    const net = fauxReseau();
    const erreurs = [];
    const p = createVoicePlayer({ http: net.http, onError: (m) => erreurs.push(m) });
    p.enqueue("Phrase A1.", false);
    p.enqueue("Phrase A2.", false);
    await attends(1);
    p.stop(); // abandonne A1 et A2 en vol
    p.enqueue("Phrase B.", false);
    await attends(5);
    assert.deepEqual(erreurs, [], "toast sur un simple abandon");
    const b = net.appels.findIndex((a) => JSON.parse(a.opts.body).text === "Phrase B.");
    assert.ok(b >= 0, "B n'a jamais été demandée : la file a été vidée");
    net.rends(b);
    await attends(5);
    assert.equal(lecteurs[lecteurs.length - 1].paused, false, "B ne joue pas");
  });

  // -- Dictée : _voice.js piloté avec un faux micro -----------------------

  function monteDictee() {
    const net = fauxReseau();
    const toasts = [];
    let micros = 0,
      rappels = null;
    const deps = {
      diagnostic: function () {
        return { dictation: { ok: true, reason: "" }, read: { ok: true, reason: "" } };
      },
      createMic: function (o) {
        micros++;
        rappels = o;
        let state = "stopped";
        return {
          start: async function () {
            state = "listening";
            o.onState("listening");
          },
          stop: async function () {
            state = "stopped";
            o.onState("stopped");
          },
          suspend() {},
          resume() {},
          state: () => state,
        };
      },
    };
    const refs = {
      settings: Vue.ref({ voice_input_enabled: true }),
      features: Vue.ref({ voice_stt: true, voice_tts: true }),
      inputMessage: Vue.ref(""),
      inputRef: Vue.ref(null),
      messages: Vue.ref([]),
    };
    const api = createVoice(refs, {
      deps,
      http: new HttpClient(net.http.session, function (url, init) {
        if (url === "/api/voice/status")
          return Promise.resolve(
            new Response(
              JSON.stringify({
                stt: true,
                tts: true,
                dictation: true,
                reply: true,
                language: "fr",
                sample_rate: 16000,
                max_utterance_sec: 30,
                max_upload_mb: 10,
                max_chars: 2000,
                voice: null,
              }),
              { status: 200, headers: { "content-type": "application/json" } },
            ),
          );
        return net.fetchFaux(url, init);
      }),
      showToast: (msg) => toasts.push(msg),
    });
    return { api, net, refs, toasts, micros: () => micros, rappels: () => rappels };
  }

  await ta("les phrases dictées s'insèrent dans l'ordre où elles ont été dites", async () => {
    const d = monteDictee();
    await d.api.toggleDictation();
    const o = d.rappels();
    o.onUtterance({}, 3000); // longue
    o.onUtterance({}, 800); // courte, revient d'abord
    await attends(1);
    d.net.rends(1, { text: "deuxième" });
    await attends(5);
    assert.equal(d.refs.inputMessage.value, "", "la seconde phrase est passée devant la première");
    d.net.rends(0, { text: "première" });
    await attends(5);
    assert.equal(d.refs.inputMessage.value, "première deuxième");
  });

  await ta("une transcription en retard ne tombe pas dans une autre conversation", async () => {
    const d = monteDictee();
    await d.api.toggleDictation();
    d.rappels().onUtterance({}, 1000);
    await attends(1);
    d.api.cancelVoice(); // changement de conversation
    d.refs.inputMessage.value = "brouillon de l'autre chat";
    d.net.rends(0, { text: "phrase perdue" });
    await attends(5);
    assert.equal(d.refs.inputMessage.value, "brouillon de l'autre chat");
  });

  await ta("un double-clic n'ouvre qu'un seul micro", async () => {
    const d = monteDictee();
    const a = d.api.toggleDictation();
    const b = d.api.toggleDictation();
    await Promise.all([a, b]);
    assert.equal(d.micros(), 1);
  });

  await ta("une panne du service arrête la dictée avec UN seul message", async () => {
    const d = monteDictee();
    await d.api.toggleDictation();
    const o = d.rappels();
    o.onUtterance({}, 1000);
    o.onUtterance({}, 1000);
    await attends(1);
    d.net.rendsEchec(0, 502, { detail: "Moteur vocal injoignable." });
    d.net.rendsEchec(1, 502, { detail: "Moteur vocal injoignable." });
    await attends(5);
    assert.equal(d.toasts.length, 1, JSON.stringify(d.toasts));
    assert.equal(d.api.voiceState.value, "stopped");
  });

  await ta("l'envoi du message coupe le micro et jette les phrases en vol", async () => {
    const d = monteDictee();
    await d.api.toggleDictation();
    d.rappels().onUtterance({}, 1000);
    await attends(1);
    d.api.stopDictation(); // clic sur Envoyer
    assert.equal(d.api.voiceState.value, "stopped");
    d.net.rends(0, { text: "phrase en retard" });
    await attends(5);
    assert.equal(d.refs.inputMessage.value, "", "la phrase est retombée dans la zone vidée");
  });

  fin();
})();
