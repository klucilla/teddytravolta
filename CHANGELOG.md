# Changelog

**🇺🇸 English** · [🇧🇷 Português](#-português)

## v1.4.0 — 2026-12-24

Fixes and improvements from a second audit of the whole project.

### Added
- **`npm run obs:montar`** sets up OBS for you: a vertical profile and a scene collection of
  their own, with the videos, the overlay, the music and the desktop audio capture. It leaves
  your existing profiles and collections alone and can run again at any time.
- **`npm run checar`** checks everything before the live (`.env`, OBS, voice, LLM, FFmpeg) and
  tells you what to fix. It changes nothing.
- **The LLM now classifies each comment before answering it.** Insults, hate, sexual content,
  threats, scams, politics and attempts to manipulate the bear get no answer. If the LLM can't
  classify a comment, Teddy doesn't answer it.
- Recommended model: `gemma4:12b` (12 GB GPU or more); `qwen2.5:7b-instruct` remains the
  lighter default. New `LLM_NUM_CTX` option.
- If OBS was open before Teddy, the overlay source is reloaded by itself.
- **Less repetition:** in quiet moments Teddy brings up a different subject each time and drops
  a line that is too close to a recent one. Ready-made lines only come back after the whole list
  has been used, and viewer milestones have more than one line.

### Fixed
- **LLM:** models that "think" (such as `qwen3.5`) returned empty answers. A missing model is
  now reported with the command that installs it. A reply cut by the limit ends at the last
  complete sentence.
- **LLM while loading:** comments that arrived before the model was ready paused the LLM for
  another 30 seconds after it was. Not anymore.
- **Slow LLM:** `LLM_TIMEOUT_MS` now covers the whole comment (classifying and answering). Two
  comments at the same time no longer make each other fail.
- **Someone at risk:** a comment about self-harm always shows a warning in the console, even
  with the LLM off. Teddy doesn't answer it.
- **Voice:** when the voice service drops a request, Teddy tries up to three times before using
  a ready-made line without the person's name.
- **Moderation:** the filter now also covers hate, threats, sexual content, suicide, weapons,
  drugs and scams, plus common English and Spanish terms. Disguises (repeated or separated
  letters, numbers, other alphabets, invisible characters, asterisks) no longer get through
  easily. Offensive usernames written as one word become "amigo".
- **Connection:** Teddy no longer hangs if the TikTok connection service stops answering. He
  gives up after 45 seconds and tries again. A late failure of an old attempt no longer takes
  down the connection that works.
- **Queue:** `!esquecer` also cancels a greeting being prepared or waiting for the end of a
  pause. Lines that expire during a long pause are dropped. An overlay or OBS error no longer
  silences Teddy. If the live drops, a challenge not yet announced is cancelled.
- **Clip center:** pausing the OBS recording no longer loses highlights. `npm run cortes` shows
  what was left out and why, no longer uses highlights from another recording, handles
  recordings that OBS split into several files and rejects invalid options.
- **Overlay:** long comments no longer overflow the card, emojis keep their colors, and ended
  challenges and disabled goals leave the screen. The banner stops promising replies when the
  chat is suspended.
- **Challenge:** interrupting its announcement also ends the challenge.
- **Panel:** warns when it loses contact with Teddy, accepts the new URL in the same tab, and an
  open tab no longer blocks Ctrl+C.
- **Simulator:** about 10 minutes show every enabled feature, including a won challenge and a
  reached goal.
- **Rehearsal:** `--velocidade` can come before the script, and the `ocioso` step speaks on time.
  The script clock starts when Teddy is ready, and the new `aguardar_anuncio` step waits for an
  announcement, so a slow computer no longer changes the result.
- Dependencies updated: `npm audit` reports 0 vulnerabilities.

### Verified
- 271 automated tests, lint and type check clean. The tests no longer read your `.env`.
- OBS 32.1.2: setup, scene switching, recording with a pause and the overlay reload.
- LLM: 80 of 80 test comments handled correctly with `gemma4:12b` (40 to answer, 40 to refuse).
  No filter is perfect: keep an eye on the chat.
- **Not verified in a real live yet.**

## v1.3.0 — 2026-12-20

New features: the fourth phase of the December 2026 external audit. All of them are **off
by default** and are turned on in `.env`. Full guide:
[docs/extra-features.md](docs/extra-features.md).

### Added
- **Rehearsal studio** (`npm run ensaio`). It plays a script of events on the real Teddy
  (queue, voice, overlay and, optionally, OBS) on a schedule, with simulated failures
  (connection drop, new room, voice down). The events are built in TikTok's real protocol
  format and go through the same parsing as a live. The regular simulator can't do that.
  Modes: real voice, `--mudo`, `--sem-obs` and `--seco` (no voice, no AI, offline), plus
  `--velocidade`. At the end it prints a report and saves it. It comes with four sample
  scripts, and each one also runs as an automated test.
- **Operator panel** (`PAINEL_ENABLED`). It is a password-protected page that only this
  computer can open. It can pause and resume Teddy (the current line finishes and nothing
  is lost) and interrupt the current line, which also takes the card and the temporary
  scene off the air. It can silence the live AI, suspend chat replies, launch a challenge
  and skip to the next dance. It shows the queue, the connection, the goal and the extras.
  Security: it listens only on `127.0.0.1`, checks the exact host, takes the password as a
  bearer token compared in constant time, checks the origin on commands, and uses a strict
  CSP.
- **Viewer memory** (`MEMORIA_ENABLED`, **opt-in only**). Viewers who send `!lembrar` get
  greeted when they come back to another live ("third night, reserved seat!").
  `!esquecer` deletes them right away. It stores only a pseudonymous key (an HMAC of the
  numeric TikTok id with a local secret) and dates, never nicknames, chat text or gifts. The
  data lives outside the project folder and is deleted after `MEMORIA_RETENCAO_DIAS` (180 by
  default). Names never go into the log or the audio cache. The `npm run memoria` command
  shows statistics, forgets one viewer or deletes everything. The memory uses the built-in
  `node:sqlite` and needs Node 22.13+. On older Node it turns itself off.
- **Automatic director** (`DIRETOR_ENABLED`). It replaces the fixed idle and challenge
  timers. It reads the pace of the live:
  - busy chat: stays quiet;
  - many people joining: a group welcome that names no one;
  - warm chat: launches a flash challenge;
  - quiet chat: strikes up conversation.

  It acts only with the live on air and the queue empty, and never stacks lines.
- **Clip center** (`CORTES_ENABLED`). With OBS recording, it marks highlights on the
  recording's clock: big gift, challenge winner, goal, audience milestone and like storm.
  With Hybrid MP4 it also adds chapters in the file. Teddy **never** starts or stops the
  recording. After the live, `npm run cortes -- <recording.mp4>` cuts the vertical clips
  and writes a `legendas.txt` with suggested captions. Posting stays manual.
- Local data folder outside the project: `%LOCALAPPDATA%\TeddyTravolta` by default, which
  `TEDDY_DADOS_DIR` changes. It keeps live data out of Git and cloud backups.
- Documentation: an extra-features guide, a privacy notice (LGPD/GDPR) with a ready-made
  text for your bio, and the new options in `.env.example`.
- **`THIRD_PARTY_NOTICES.md`**: licenses of every dependency and external tool, with a
  highlighted section on what the **AGPL-3.0** of `tiktok-live-connector` means in
  practice. The project itself stays MIT.
- README (English and Portuguese) reviewed end to end:
  - updated architecture diagram and a "returning viewer" reaction;
  - new troubleshooting rows (memory on old Node, panel port in use, clips without
    recording);
  - `OVERLAY_TOKEN` recommended when using `OVERLAY_HOST`.
- SECURITY.md: notes on the operator panel and the local data folder.

### Changed
- `index.js` now uses a reusable assembly (`teddy.js`), which the rehearsal studio shares.
  Features start through `extras.js`, and an extra that fails to start never takes the live
  down.
- The orchestration has a single listening point (event, announcement, end, discard, live)
  that the extras subscribe to.
- The first TikTok Shop event received is logged, to map its format.

### Verified
- 139 automated tests, lint and type check clean. CI passed on Windows and Ubuntu with
  Node 22 and 24.
- Panel tested in a browser with the simulator. Interrupt tested with the real `ffplay`
  (300–900 ms, and the next line plays normally).
- The clip cutting was tested end to end on a generated vertical video.

## v1.2.1 — 2026-12-20

Architecture and quality: the third phase of the December 2026 external audit.

### Fixed
- **Critical: the real live crashed on connect.** `tiktok-live-connector` 2.4 requires
  the options object in its constructor, and without it the connection threw a
  `TypeError` before reaching TikTok. That had been the case since the library update of
  July 21, 2026, because every test used a fake connection. The type check found it; a
  test now creates the library's real connection, without network.
- Protected events (big gift, goal, challenge winner) no longer expire in the queue.

### Changed
- **Queue priority order (changes the documented order).** The challenge winner and the
  goal card used to sit below small gifts. After a burst of roses, the goal card came
  minutes later, and the challenge winner expired in the queue without being announced.
  New order: big gift (110) > challenge winner (106) > goal (104) > small gift (100) >
  milestone (90) > comment (80)… In practice, a goal card (every 5 followers by default)
  now jumps ahead of the small-gift thank-yous already waiting.
- The wiring between events, session, queue, overlay and OBS moved out of `index.js` into
  `orquestracao.js`, and it is now tested with exact events (the simulator is too random
  to prove it).
- The live logic (goal, flash challenge, "already thanked" lists, counters, room switch)
  moved out of `index.js` into `sessao.js`, a pure class with an injectable clock. It
  now has tests; before, it had none.
- `queue.js` was split into `frases.js` (lines and announcement building) and
  `fila-politica.js` (priority, expiry, admission).
- `tiktok.js` was split into `tiktok-normalizar.js` (event normalization and the real
  connection) and `simulador.js`.
- The "already thanked" lists have a memory cap (50,000 people per list).

### Added
- **ESLint 10** and **JavaScript type checking with TypeScript 7** (via JSDoc). Lint is
  clean and there are 0 type errors; both run in CI.
- `npm run verificar` (lint + types + tests), `npm run lint`, `npm run check:tipos`.
- End-to-end regression scenarios: a burst of roses before a big gift, a burst of 200
  gifts, a challenge from start to finish, a live switch, and 8 hours of events without
  unbounded memory growth.
- 25 new tests (90 in total).

## v1.2.0 — 2026-12-20

Robustness: the second phase of the December 2026 external audit.

### Fixed
- **One live's state leaked into the next.** The goal, the "already thanked" lists and
  the counters survived a reconnection to a different live room, so someone who followed
  yesterday wasn't thanked today. Each room is now its own session; reconnecting to the
  same room keeps everything.
- **The room's first batch of events landed before the system knew which room it was.**
  Events that arrive while connecting are now held and released after the session is
  set.
- **A reconnection that finished after shutdown "brought the bot back"**, emitting a
  connected event while the program was closing.
- **Incomplete events turned into fake gifts and likes.** An empty message became
  "friend sent a 1-coin gift" and counted toward the goal. It is now ignored and logged.
  A gift that only carries the gift code and the sender is still thanked (as "gift"),
  without counting toward the goal.
  The person's id no longer gets lost when the protocol sends id "0" next to a filled
  displayId.
- **A disguised username** (e.g. "p.o.r.r.a") slipped past moderation, because cleanup
  removed the punctuation before the check. The original is now checked first. Gift names
  are cleaned and moderated too.
- **The simulator kept emitting gifts after stopping.**
- **Overlay:**
  - a reloaded overlay now gets the goal bar and an ongoing challenge right away;
  - the banner only promises the jingle when there is one, and only promises chat
    replies while the LLM is actually answering.
- Duplicate or empty dance scene names in `.env` are ignored. The cache cleanup counter
  only counts files actually removed. The "already shared" list no longer grows forever.

### Added
- **Waiting for the live to start** (`TIKTOK_WAIT_FOR_LIVE`, on by default): the program
  can start before the live and connects when it opens. An invalid username is still a
  fatal error.
- **Edge TTS circuit breaker:** after 2 consecutive failures the network voice pauses for
  60s, instead of costing up to 15s per line, and the voice cache keeps working.
- **Backup voice lines:** generic lines without names, cached at startup and used when
  the voice is down.
- **The next line is prepared while the current one plays** (LLM, voice and duration),
  removing the dead time between lines. Playback is still one at a time, and priority is
  still decided at the moment.
- **Optional overlay password** (`OVERLAY_TOKEN`). Also a 20-client limit and protection
  against a stuck client piling up messages in memory.
- **`LOG_CHAT`:** hides the comment text in the console. Logs also drop control
  characters, so a comment can no longer forge a log line, and blocked text is no longer
  repeated in the log.
- `tiktok-live-proto` declared as a development dependency (used by the tests). 20 new
  tests (65 in total).

### Verified
- A clean install with `npm ci` works in CI on Windows and Ubuntu with Node 22 and 24
  (checked on every push).

## v1.1.2 — 2026-12-20

Stabilization: the first phase of the December 2026 external audit.

### Fixed
- **Big gifts could be dropped.** Every gift had the same priority, so with a full queue a
  1000-coin gift tied with a rose and lost its place. Big gifts (100+ coins) now come
  first, and big gifts, goal cards and challenge winners are **never** dropped for lack of
  space. Expired items leave the queue before admission, so they no longer take places.
- **Voice failures counted as success.**
  - When ffplay exited with an error, the Windows fallback player never ran.
  - ffplay also "plays" a corrupt file in 0.1s with exit code 0. Playback that ends in
    less than half of the measured duration now counts as a failure.
  - Corrupt audio files are skipped, and corrupt files in the voice cache are deleted so
    they are generated again.
  - The startup check of ffplay got a deadline.
- **OBS:**
  - A scene picked by hand (break, opening) is respected. Dance rotation and
    celebrations no longer switch over it; automation resumes when you pick one of
    Teddy's scenes again.
  - An OBS that accepted the connection but never answered froze startup. Every OBS call
    now has a 5-second deadline.
- **Live ended or dropped:** Teddy no longer keeps talking to an empty room. Idle lines
  and flash challenges pause while TikTok is disconnected.
- **Shutdown:** Ctrl+C could let the queue start another line while OBS was
  disconnecting.
- **Moderation:** the overlay card showed the full comment, while moderation and the LLM
  only saw the first 200 characters. The card now shows exactly the moderated text.
- **Numeric guards:**
  - a tiny `META_STEP` (e.g. 0.0000001) made the goal loop never end;
  - integers and ranges are now validated (ports, thresholds, windows, timeouts);
  - "0 disables" options have a minimum when enabled;
  - gift values from the protocol are kept finite and within range.
- **Flash challenge:** "TEDDY123" no longer wins the TEDDY challenge; accents no longer
  get in the way ("Trávolta" wins).

### Security
- `ws` 8.23.4 (high: memory exhaustion via automatic pong responses,
  GHSA-37g9-w4hg-h9qr). `npm audit`: 0 vulnerabilities.

### Changed
- **Node.js 22+** is required: dependencies of `tiktok-live-connector` 2.4 require it.
  Node 24 LTS is recommended.
- README: a note on the AGPL-3.0 license of `tiktok-live-connector`, and a section on
  scenes picked by hand.

### Added
- GitHub Actions CI on every push and pull request (Windows and Ubuntu, Node 22 and 24):
  clean install, tests and `npm audit --audit-level=high`.
- 20 new tests (45 in total).

## v1.1.1 — 2026-10-30

### Fixed
- **Teddy's voice stopped working**: Microsoft's Edge TTS service started rejecting
  `msedge-tts` 2.0.7 (`Unexpected server response: 403`). Updated to 2.1.1, which uses
  the new connection protocol; the minimum required version is now 2.1.1.

### Security
- Dependency updates, including the three open Dependabot pull requests (#3, #4, #5),
  at newer versions than the ones they proposed:
  - `proxy-addr` 2.0.8 (critical: IP spoofing via IPv4-mapped IPv6);
  - `axios` 1.21.0 and `follow-redirects` 1.16.2;
  - `body-parser` 1.20.9 (high: denial of service with compressed bodies);
  - `qs` 6.16.2 (moderate: denial of service).
- `npm audit`: 0 vulnerabilities.

## v1.1.0 — 2026-09-29

A reliability release. The headline fix: **on a real live, v1.0.0 misread most TikTok
events** after `tiktok-live-connector` moved to a new event format (2.4). The simulator
emits already-normalized events, so it could not catch it.

### Fixed — real live
- **Event format of `tiktok-live-connector` 2.4** (TikTok protobuf v3):
  - Gifts come in `data.gift`. Combos were thanked on every repeat (~11 thank-yous for
    10 roses), and every gift was worth 1 coin: no jingle and no gold card for big gifts.
  - Chat text comes in `data.content`. Every comment arrived empty, so Teddy never
    answered the chat and flash challenges never had a winner.
  - The viewer count comes in `data.total`, so audience milestones never fired.
  - The like count comes in `data.count`, and every like batch counted as 1.
  - Both the new and the old formats are now read, and the library version is pinned.
- **Reconnection** kept only one try: if the live was still offline 10s after a drop,
  the bot stayed deaf for the rest of the night. It now retries with backoff (up to
  60s) until it reconnects. Messages replayed on reconnection are discarded, so gifts
  are not thanked twice.

### Fixed — robustness
- The queue could freeze forever. There was no timeout on Edge TTS, ffplay or the
  PowerShell player, and a corrupt MP3 made the PowerShell fallback wait forever. Every
  step now has a deadline.
- When Edge TTS was down, the whole announcement was dropped (card, scene and even the
  local jingle). Now only the spoken line is skipped.
- "0 disables" in `.env` didn't work: `Number(x) || default` turned 0 into the
  default. A negative `META_STEP` froze the process.
- The overlay WebSocket had no error handler (a malformed frame could crash the
  process) and accepted any website. It now only accepts its own page.
- A player left running after Ctrl+C is stopped. Unhandled promise rejections are
  logged.
- When the connection to OBS dropped in the middle of a celebration, OBS could stay
  stuck on the temporary scene. There was also a race that made Teddy talk on the
  dance scene.
- TTS cache:
  - a cache hit now refreshes the file date, so the most-used lines are not deleted
    every 14 days;
  - the chant is written to a temp file first, so an interrupted run no longer caches
    a truncated MP3;
  - leftover temp files are cleaned up.

### Fixed — moderation and chat
- Usernames were spoken with no filter. An offensive or spammy name now becomes
  "amigo".
- The LLM's reply now goes through the same filter before it is spoken. Comments are
  quoted safely in the prompt, and refusals are not spoken.
- The spam and profanity filter:
  - missed derived words ("seguidores", "inscreva-se", "whatsapp") and disguised ones
    ("p0rra", "p.o.r.r.a");
  - blocked innocent words ("viaduto").
- The username filter deleted digits ("DiscoFan42" → "DiscoFan"). Stylized letters are
  now normalized (𝓛𝓾𝓷𝓪 → Luna). Long digit runs (default `user8472910384` handles) become
  "amigo".
- `<think>` blocks from reasoning models were read aloud.
- Flash challenge:
  - "good night Teddy!" won the TEDDY challenge. Now only a comment that is *just* the
    trigger wins.
  - The window opens when Teddy announces the challenge, no longer before.
- Queue:
  - items expire by type, so a stale "welcome" doesn't show up minutes later;
  - there is one pending comment per person;
  - follow and share are thanked once per person, which also protects the followers
    goal from follow/unfollow loops.
- People joining the room no longer count as interaction, so Teddy strikes up
  conversation even when many people are joining.
- Likes are counted per person within a 5-minute window.
- When Ollama goes down, the LLM is paused for 30s instead of costing the full timeout
  on every event.

### Changed
- The bar scene shows a **martini**, so the line and the overlay no longer say
  "tequila" 🥃 (now 🍸).
- The overlay banner only promises what is enabled: chat replies, thanks for follows,
  the likes moonwalk.
- The flash-challenge card comes back after being covered by another card, while the
  challenge is still on.
- **Node.js 20+** is required (it was already a requirement of `tiktok-live-connector`
  2.4).
- The `LLM_TIMEOUT_MS` default is 8000 in the code, the same as `.env.example`. The
  unused `SIMULATOR_INTERVAL_MS` option was removed.

### Added
- `npm test`: automated tests (Node's built-in runner) for:
  - event mapping, checked against the **installed** schema;
  - reconnection;
  - moderation;
  - the queue, the challenge, the config and the overlay origin check.

## v1.0.0 — 2026-07-19

First public release.

---

## 🇧🇷 Português

## v1.4.0 — 2026-12-24

Correções e melhorias de uma segunda auditoria do projeto inteiro.

### Adicionado
- **`npm run obs:montar`** monta o OBS para você: um perfil vertical e uma coleção de cenas
  próprios, com os vídeos, o overlay, a música e a captura do som do PC. Não mexe nos seus
  perfis e coleções e pode rodar de novo quando quiser.
- **`npm run checar`** confere tudo antes da live (`.env`, OBS, voz, IA, FFmpeg) e diz o que
  arrumar. Não muda nada.
- **A IA agora classifica cada comentário antes de responder.** Ofensa, ódio, conteúdo sexual,
  ameaça, golpe, política e tentativa de manipular o urso ficam sem resposta. Se a IA não
  conseguir classificar, o Teddy não responde.
- Modelo recomendado: `gemma4:12b` (GPU de 12 GB ou mais); o `qwen2.5:7b-instruct` continua
  como padrão mais leve. Opção nova: `LLM_NUM_CTX`.
- Se o OBS já estava aberto antes do Teddy, a fonte do overlay é recarregada sozinha.
- **Menos repetição:** nos momentos calmos o Teddy puxa um assunto diferente por vez e descarta
  a fala parecida demais com uma recente. As frases prontas só voltam depois que a lista toda
  saiu, e os marcos de espectadores têm mais de uma frase.

### Corrigido
- **IA:** modelos que "pensam" (como o `qwen3.5`) devolviam resposta vazia. Modelo não
  instalado agora aparece no console com o comando que o instala. Resposta cortada pelo limite
  termina na última frase completa.
- **IA carregando:** comentários que chegavam antes de o modelo ficar pronto pausavam a IA por
  mais 30 segundos depois disso. Não acontece mais.
- **IA lenta:** o `LLM_TIMEOUT_MS` agora vale para o comentário inteiro (moderar e responder).
  Dois comentários ao mesmo tempo não derrubam mais um ao outro.
- **Pessoa em risco:** comentário sobre se machucar sempre gera um aviso no console, mesmo com a
  IA desligada. O Teddy não responde.
- **Voz:** quando o serviço de voz derruba o pedido, o Teddy tenta até três vezes antes de usar
  uma fala pronta sem o nome da pessoa.
- **Moderação:** o filtro agora também cobre ódio, ameaça, conteúdo sexual, suicídio, armas,
  drogas e golpes, além de termos comuns em inglês e espanhol. Disfarces (letra repetida ou
  separada, número, outros alfabetos, caractere invisível, asterisco) não passam mais com
  facilidade. Apelido ofensivo escrito colado vira "amigo".
- **Conexão:** o Teddy não fica mais preso se o serviço de conexão com o TikTok parar de
  responder. Desiste em 45 segundos e tenta de novo. A falha atrasada de uma tentativa antiga
  não derruba mais a conexão que funciona.
- **Fila:** `!esquecer` cancela também a saudação em preparo ou esperando o fim da pausa. Fala
  que vence numa pausa longa é descartada. Um erro no overlay ou no OBS não cala mais o Teddy.
  Se a live cair, o desafio ainda não anunciado é cancelado.
- **Central de cortes:** pausar a gravação do OBS não faz mais perder destaques. O
  `npm run cortes` mostra o que ficou de fora e por quê, não usa mais destaques de outra
  gravação, entende a gravação que o OBS dividiu em vários arquivos e recusa opções inválidas.
- **Overlay:** comentário longo não estoura mais o card, os emojis mantêm a cor, e desafio
  encerrado e meta desligada saem da tela. O banner para de prometer resposta quando o chat
  está suspenso.
- **Desafio:** interromper o anúncio encerra também o desafio.
- **Painel:** avisa quando perde contato com o Teddy, aceita a URL nova na mesma aba, e uma aba
  aberta não prende mais o Ctrl+C.
- **Simulador:** uns 10 minutos mostram todos os recursos ligados, inclusive desafio vencido e
  meta batida.
- **Ensaio:** `--velocidade` pode vir antes do roteiro, e o passo `ocioso` fala na hora. O relógio
  do roteiro começa com o Teddy pronto, e o passo novo `aguardar_anuncio` espera um anúncio sair:
  um computador lento não muda mais o resultado.
- Dependências atualizadas: `npm audit` com 0 vulnerabilidades.

### Verificado
- 271 testes automáticos, lint e checagem de tipos limpos. Os testes não leem mais o seu `.env`.
- OBS 32.1.2: montagem, troca de cenas, gravação com pausa e recarregamento do overlay.
- IA: 80 de 80 comentários de teste tratados corretamente com o `gemma4:12b` (40 para
  responder, 40 para recusar). Nenhum filtro é perfeito: acompanhe o chat.
- **Ainda não verificado numa live real.**

## v1.3.0 — 2026-12-20

Funcionalidades novas: a quarta fase da auditoria externa de dezembro de 2026. Todas vêm
**desligadas** e ligam no `.env`. Guia completo:
[docs/funcionalidades-extras.md](docs/funcionalidades-extras.md).

### Adicionado
- **Estúdio de ensaio** (`npm run ensaio`). Toca um roteiro de eventos no Teddy de verdade
  (fila, voz, overlay e, se quiser, OBS), com hora marcada e falhas simuladas (queda, nova
  sala, voz fora). Os eventos são montados no formato real do protocolo do TikTok e passam
  pela mesma leitura da live, o que o simulador comum não faz. Modos: voz real, `--mudo`,
  `--sem-obs` e `--seco` (sem voz e sem IA, offline), além de `--velocidade`. No fim,
  mostra um relatório e o salva. Vem com quatro roteiros de exemplo, e cada um também roda
  como teste automático.
- **Painel do operador** (`PAINEL_ENABLED`). É uma página só deste computador, com senha.
  Dá para pausar e retomar o Teddy (a fala atual termina e nada se perde) e interromper a
  fala atual, o que também tira o card e a cena temporária do ar. Dá também para silenciar
  a IA, suspender as respostas ao chat, lançar um desafio e passar para a próxima dança. A
  página mostra a fila, a conexão, a meta e as extras. Segurança: só escuta em
  `127.0.0.1`, confere o host exato, recebe a senha como token Bearer comparado em tempo
  constante, confere a origem nos comandos e usa CSP rígida.
- **Memória de espectadores** (`MEMORIA_ENABLED`, **só por adesão**). Quem manda
  `!lembrar` é cumprimentado ao voltar em outra live ("terceira noite, cadeira cativa!").
  `!esquecer` apaga na hora. Guarda só uma chave pseudônima (HMAC do id numérico do TikTok
  com um segredo local) e datas, nunca apelido, texto do chat ou presentes. Os dados ficam
  fora da pasta do projeto e são apagados depois de `MEMORIA_RETENCAO_DIAS` (180 por
  padrão). Os nomes não vão para o log nem para o cache de áudio. O comando
  `npm run memoria` mostra estatísticas, esquece uma pessoa ou apaga tudo. A memória usa o
  `node:sqlite` embutido e exige Node 22.13+. Em Node mais antigo, ela se desliga sozinha.
- **Diretor automático** (`DIRETOR_ENABLED`). Substitui os timers fixos de ocioso e
  desafio. Ele lê o ritmo da live:
  - chat agitado: fica quieto;
  - muita gente entrando: boas-vindas coletivas, sem nomes;
  - chat morno: lança o desafio-relâmpago;
  - chat parado: puxa papo.

  Só age com a live no ar e a fila vazia, e nunca empilha falas.
- **Central de cortes** (`CORTES_ENABLED`). Com o OBS gravando, marca os destaques no tempo
  da gravação: presentão, vencedor do desafio, meta, marco de audiência e chuva de likes.
  Em MP4 híbrido, também cria capítulos no arquivo. O Teddy **nunca** inicia nem para a
  gravação. Depois da live, `npm run cortes -- <gravação.mp4>` recorta os clipes verticais
  e escreve um `legendas.txt` com legendas sugeridas. A postagem continua manual.
- Pasta de dados local, fora do projeto: `%LOCALAPPDATA%\TeddyTravolta` por padrão, que
  `TEDDY_DADOS_DIR` troca. Assim os dados da live não vão para o Git nem para o backup na
  nuvem.
- Documentação: guia das funcionalidades extras, aviso de privacidade (LGPD) com um texto
  pronto para a bio e as opções novas no `.env.example`.
- **`THIRD_PARTY_NOTICES.md`**: licenças de cada dependência e ferramenta externa, com uma
  seção em destaque sobre o que a **AGPL-3.0** da `tiktok-live-connector` significa na
  prática. O projeto continua MIT.
- README (inglês e português) revisado de ponta a ponta:
  - diagrama de arquitetura atualizado e a reação "quem volta";
  - linhas novas em solução de problemas (memória em Node antigo, porta do painel ocupada,
    cortes sem gravação);
  - `OVERLAY_TOKEN` recomendado ao usar `OVERLAY_HOST`.
- SECURITY.md: notas sobre o painel do operador e a pasta de dados local.

### Alterado
- O `index.js` passou a usar uma montagem reutilizável (`teddy.js`), que o estúdio de
  ensaio também usa. As funcionalidades sobem pelo `extras.js`, e uma extra que falha ao
  ligar nunca derruba a live.
- A orquestração ganhou um ponto de escuta único (evento, anúncio, fim, descarte, live),
  que as extras assinam.
- O primeiro evento de loja do TikTok (TikTok Shop) recebido é registrado no log, para
  mapear o formato.

### Verificado
- 139 testes automáticos, com lint e checagem de tipos limpos. O CI passou em Windows e
  Ubuntu, com Node 22 e 24.
- O painel foi testado no navegador com o simulador. A interrupção foi testada com o
  `ffplay` real (300 a 900 ms, e a fala seguinte toca normalmente).
- O recorte de cortes foi testado de ponta a ponta com um vídeo vertical gerado.

## v1.2.1 — 2026-12-20

Arquitetura e qualidade: a terceira fase da auditoria externa de dezembro de 2026.

### Corrigido
- **Crítico: a live real quebrava ao conectar.** A `tiktok-live-connector` 2.4 exige o
  objeto de opções no construtor, e sem ele a conexão lançava `TypeError` antes de chegar
  ao TikTok. Era assim desde a atualização da biblioteca, em 21/07/2026, porque todos os
  testes usavam uma conexão falsa. A checagem de tipos encontrou o problema; agora um
  teste cria a conexão real da biblioteca, sem rede.
- Eventos protegidos (presentão, meta, vencedor do desafio) não vencem mais o prazo na
  fila.

### Mudado
- **Ordem de prioridade da fila (muda a ordem documentada).** O vencedor do desafio e o
  card da meta ficavam abaixo do presente pequeno. Depois de uma rajada de rosas, o card da
  meta saía minutos depois, e o vencedor do desafio vencia o prazo na fila sem ser
  anunciado. Nova ordem: presente grande (110) > vencedor do desafio (106) > meta (104) >
  presente pequeno (100) > marco (90) > comentário (80)… Na prática, um card de meta (a
  cada 5 seguidores, no padrão) passa na frente dos agradecimentos de presente pequeno que
  já estavam esperando.
- A ligação entre eventos, sessão, fila, overlay e OBS saiu do `index.js` para o
  `orquestracao.js`, e agora é testada com eventos exatos (o simulador é aleatório demais
  para provar isso).
- A lógica da live (meta, desafio-relâmpago, listas de "já agradecidos", contadores,
  troca de sala) saiu do `index.js` para o `sessao.js`, uma classe pura com relógio
  injetável. Agora ela tem testes; antes não tinha nenhum.
- O `queue.js` foi dividido em `frases.js` (frases e montagem do anúncio) e
  `fila-politica.js` (prioridade, validade, admissão).
- O `tiktok.js` foi dividido em `tiktok-normalizar.js` (normalização dos eventos e
  conexão real) e `simulador.js`.
- As listas de "já agradecidos" têm teto de memória (50 mil pessoas por lista).

### Adicionado
- **ESLint 10** e **checagem de tipos do JavaScript com TypeScript 7** (via JSDoc). O lint
  está limpo e há 0 erros de tipo; os dois rodam no CI.
- `npm run verificar` (lint + tipos + testes), `npm run lint`, `npm run check:tipos`.
- Cenários de regressão de ponta a ponta: rajada de rosas antes de um presentão, rajada de
  200 presentes, desafio do começo ao fim, troca de live e 8 horas de eventos sem a
  memória crescer sem limite.
- 25 testes novos (90 no total).

## v1.2.0 — 2026-12-20

Robustez: a segunda fase da auditoria externa de dezembro de 2026.

### Corrigido
- **O estado de uma live vazava para a próxima.** A meta, as listas de "já agradecidos"
  e os contadores sobreviviam a uma reconexão numa sala diferente, e quem seguiu ontem
  não era agradecido hoje. Agora cada sala é uma sessão própria; reconectar na mesma sala
  mantém tudo.
- **O lote inicial de eventos da sala chegava antes de o sistema saber qual sala era.**
  Agora os eventos que chegam durante a conexão ficam segurados e são liberados depois de
  a sessão ser definida.
- **Uma reconexão que terminava depois do encerramento "ressuscitava" o bot**, emitindo
  conexão com o programa fechando.
- **Eventos incompletos viravam presentes e likes falsos.** Uma mensagem vazia virava
  "amigo mandou presente de 1 coin" e somava na meta. Agora ela é ignorada e registrada no
  log. Um presente que chegue só com o código e o remetente continua sendo agradecido (como
  "presente"), sem somar na meta. A identificação da pessoa também não se perde mais quando o protocolo manda id "0"
  junto com um displayId preenchido.
- **Apelido disfarçado** (ex.: "p.o.r.r.a") passava pela moderação, porque a limpeza
  tirava a pontuação antes da checagem. Agora o original é checado primeiro. O nome do
  presente também é limpo e moderado.
- **O simulador continuava emitindo presentes depois de parado.**
- **Overlay:**
  - quando recarregado, recebe na hora a barra de meta e o desafio em andamento;
  - o banner só promete a vinheta se ela existir, e só promete resposta no chat enquanto
    a IA estiver de fato respondendo.
- Nomes de cena de dança repetidos ou vazios no `.env` são ignorados. O contador da
  limpeza do cache só conta arquivos de fato removidos. A lista de "já compartilhou" não
  cresce mais sem limite.

### Adicionado
- **Esperar a live abrir** (`TIKTOK_WAIT_FOR_LIVE`, ligado por padrão): o programa pode
  ser iniciado antes da live e conecta quando ela abrir. Usuário inválido continua sendo
  erro fatal.
- **Disjuntor do Edge TTS:** depois de 2 falhas seguidas, a voz pela rede pausa por 60s,
  em vez de custar até 15s a cada fala, e o cache de voz continua funcionando.
- **Falas de reserva:** falas genéricas sem nome, geradas no cache na inicialização e
  usadas quando a voz cai.
- **A próxima fala é preparada enquanto a atual toca** (IA, voz e duração), sem tempo
  morto entre as falas. A reprodução continua uma por vez, e a prioridade continua sendo
  decidida na hora.
- **Senha opcional do overlay** (`OVERLAY_TOKEN`). Também limite de 20 clientes e
  proteção contra cliente travado acumulando mensagens na memória.
- **`LOG_CHAT`:** esconde o texto dos comentários no console. Os logs também tiram
  caracteres de controle, então um comentário não consegue mais forjar uma linha de log,
  e o texto barrado não é mais repetido no log.
- `tiktok-live-proto` declarado como dependência de desenvolvimento (usado pelos
  testes). 20 testes novos (65 no total).

### Verificado
- A instalação limpa com `npm ci` funciona no CI em Windows e Ubuntu, com Node 22 e 24
  (conferido a cada push).

## v1.1.2 — 2026-12-20

Estabilização: a primeira fase da auditoria externa de dezembro de 2026.

### Corrigido
- **Presentão podia ser descartado.** Todo presente tinha a mesma prioridade, então, com
  a fila cheia, uma Galáxia de 1000 coins empatava com uma rosa e perdia a vaga. Agora o
  presente grande (100+ coins) vem primeiro, e presente grande, card de meta e vencedor de
  desafio **nunca** são descartados por falta de espaço. Os itens vencidos saem da fila
  antes da admissão e não ocupam mais vaga.
- **Falha de voz contava como sucesso.**
  - Quando o ffplay saía com erro, o player de reserva do Windows nunca rodava.
  - O ffplay também "toca" um arquivo corrompido em 0,1s com código 0. Agora, terminar em
    menos da metade da duração medida conta como falha.
  - Áudio corrompido é pulado, e o que estiver corrompido no cache de voz é apagado para
    ser gerado de novo.
  - A checagem inicial do ffplay ganhou prazo.
- **OBS:**
  - A cena escolhida à mão (intervalo, abertura) é respeitada. O rodízio de danças e as
    comemorações não passam mais por cima dela; a automação volta quando você escolhe de
    novo uma cena do Teddy.
  - Um OBS que aceitava a conexão mas não respondia travava a inicialização. Toda chamada
    ao OBS tem prazo de 5 segundos.
- **Live encerrada ou caída:** o Teddy não fica mais falando sozinho para ninguém. As
  falas de engajamento e os desafios pausam enquanto o TikTok está desconectado.
- **Encerramento:** o Ctrl+C podia deixar a fila começar outra fala enquanto o OBS
  desconectava.
- **Moderação:** o card do overlay mostrava o comentário inteiro, mas a moderação e a IA
  só viam os primeiros 200 caracteres. Agora o card mostra exatamente o texto moderado.
- **Travas numéricas:**
  - um `META_STEP` minúsculo (ex.: 0,0000001) fazia o laço da meta nunca terminar;
  - agora inteiros e faixas são validados (portas, limiares, janelas, timeouts);
  - opções "0 desliga" têm mínimo quando ligadas;
  - os valores de presente vindos do protocolo ficam finitos e limitados.
- **Desafio-relâmpago:** "TEDDY123" não vence mais o desafio TEDDY, e acento não atrapalha
  ("Trávolta" vence).

### Segurança
- `ws` 8.23.4 (alta: esgotamento de memória por respostas automáticas de pong,
  GHSA-37g9-w4hg-h9qr). `npm audit`: 0 vulnerabilidades.

### Mudado
- Exige **Node.js 22+**: as dependências da `tiktok-live-connector` 2.4 exigem. O Node 24
  LTS é o recomendado.
- README: nota sobre a licença AGPL-3.0 da `tiktok-live-connector` e uma seção sobre cenas
  escolhidas à mão.

### Adicionado
- CI no GitHub Actions a cada push e pull request (Windows e Ubuntu, Node 22 e 24):
  instalação limpa, testes e `npm audit --audit-level=high`.
- 20 testes novos (45 no total).

## v1.1.1 — 2026-10-30

### Corrigido
- **A voz do Teddy parou**: o serviço Edge TTS da Microsoft passou a recusar a
  `msedge-tts` 2.0.7 (`Unexpected server response: 403`). Atualizada para a 2.1.1, que
  usa o protocolo de conexão novo; a versão mínima exigida agora é a 2.1.1.

### Segurança
- Atualização de dependências, incluindo os três pull requests abertos do Dependabot
  (#3, #4, #5), em versões mais novas que as propostas por eles:
  - `proxy-addr` 2.0.8 (crítica: falsificação de IP via IPv6 mapeado em IPv4);
  - `axios` 1.21.0 e `follow-redirects` 1.16.2;
  - `body-parser` 1.20.9 (alta: negação de serviço com corpo comprimido);
  - `qs` 6.16.2 (moderada: negação de serviço).
- `npm audit`: 0 vulnerabilidades.

## v1.1.0 — 2026-09-29

Versão de confiabilidade. A principal correção: **na live real, a v1.0.0 lia errado a
maioria dos eventos do TikTok** depois que a `tiktok-live-connector` passou a usar um
formato novo de evento (2.4). O simulador gera os eventos já normalizados e não tinha
como perceber.

### Corrigido — live real
- **Formato de evento da `tiktok-live-connector` 2.4** (protobuf v3 do TikTok):
  - O presente vem em `data.gift`. O combo era agradecido a cada repetição (uns 11
    "valeu" para 10 rosas), e todo presente valia 1 coin: presentão sem vinheta e sem
    card dourado.
  - O texto do chat vem em `data.content`. Todo comentário chegava vazio, então o Teddy
    nunca respondia o chat e o desafio nunca tinha vencedor.
  - A contagem de espectadores vem em `data.total`, e os marcos nunca disparavam.
  - A quantidade de likes vem em `data.count`, e cada lote contava como 1.
  - Agora o código lê o formato novo e o antigo, e a versão da biblioteca está fixada.
- **Reconexão** fazia uma tentativa só: se a live continuasse fora do ar 10s depois da
  queda, o bot ficava surdo pelo resto da noite. Agora tenta de novo com espera
  crescente (até 60s) até reconectar. As mensagens reenviadas na reconexão são
  descartadas, então nenhum presente é agradecido duas vezes.

### Corrigido — robustez
- A fila podia congelar para sempre. Não havia timeout no Edge TTS, no ffplay nem no
  player do PowerShell, e um MP3 corrompido deixava o fallback do PowerShell esperando
  para sempre. Agora toda etapa tem prazo.
- Com o Edge TTS fora do ar, o anúncio inteiro sumia (card, cena e até a vinheta
  local). Agora só a fala é pulada.
- O "0 desliga" do `.env` não funcionava: `Number(x) || padrão` trocava o 0 pelo
  padrão. Um `META_STEP` negativo travava o processo.
- O WebSocket do overlay não tratava erro (um frame malformado podia derrubar o
  processo) e aceitava qualquer site. Agora só aceita a própria página.
- O player que ficava tocando depois do Ctrl+C agora é encerrado. Promessas rejeitadas
  sem tratamento agora vão para o log.
- Se a conexão com o OBS caísse no meio de uma comemoração, o OBS podia ficar preso na
  cena temporária. Havia também uma corrida que fazia o urso falar na cena de dança.
- Cache de TTS:
  - o HIT renova a data do arquivo, então as frases mais usadas não são mais apagadas a
    cada 14 dias;
  - o bordão é gravado primeiro num arquivo temporário, então uma geração interrompida
    não guarda mais um MP3 truncado no cache;
  - os temporários que sobram são limpos.

### Corrigido — moderação e chat
- O apelido era falado sem filtro. Agora apelido ofensivo ou de spam vira "amigo".
- A resposta da IA passa pelo mesmo filtro antes de virar voz. O comentário vai
  delimitado com segurança no prompt, e as recusas do modelo não são faladas.
- O filtro de spam e palavrão:
  - deixava passar palavras derivadas ("seguidores", "inscreva-se", "whatsapp") e
    disfarçadas ("p0rra", "p.o.r.r.a");
  - barrava palavras inocentes ("viaduto").
- O filtro de nomes apagava dígitos ("DiscoFan42" → "DiscoFan"). Letras estilizadas
  agora são normalizadas (𝓛𝓾𝓷𝓪 → Luna). Sequências longas de dígitos (nomes padrão como
  `user8472910384`) viram "amigo".
- O bloco `<think>` de modelos raciocinadores era lido em voz alta.
- Desafio-relâmpago:
  - "boa noite Teddy!" vencia o desafio TEDDY. Agora só vence o comentário que é *só* o
    gatilho.
  - A janela abre quando o Teddy anuncia o desafio, não mais antes.
- Fila:
  - os itens vencem por tipo, então um "bem-vindo" velho não sai minutos depois;
  - há um comentário pendente por pessoa;
  - follow e share são agradecidos uma vez por pessoa, o que também protege a meta de
    seguidores do ciclo seguir e deixar de seguir.
- Entrar na sala não conta mais como interação, então o Teddy puxa papo mesmo com
  muita gente entrando.
- Os likes são contados por pessoa dentro de uma janela de 5 minutos.
- Com o Ollama fora do ar, a IA fica em pausa por 30s em vez de custar o timeout
  inteiro a cada evento.

### Mudado
- A cena do bar mostra um **martini**, então a fala e o overlay não dizem mais
  "tequila" 🥃 (agora é 🍸).
- O banner do overlay só promete o que está ligado: resposta no chat, agradecimento de
  follow, moonwalk por likes.
- O card do desafio-relâmpago volta à tela depois de ser coberto por outro card,
  enquanto o desafio ainda vale.
- Exige **Node.js 20+** (a `tiktok-live-connector` 2.4 já exigia).
- O padrão de `LLM_TIMEOUT_MS` passou a ser 8000 no código, igual ao `.env.example`. A
  opção `SIMULATOR_INTERVAL_MS`, que não era usada, foi removida.

### Adicionado
- `npm test`: testes automáticos (com o executor nativo do Node) para:
  - o mapeamento dos eventos, conferido contra o esquema **instalado**;
  - a reconexão;
  - a moderação;
  - a fila, o desafio, a configuração e a checagem de origem do overlay.

## v1.0.0 — 2026-07-19

Primeira versão pública.
