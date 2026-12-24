# Extra features

🇺🇸 English · **[🇧🇷 Português](funcionalidades-extras.md)**

Four optional features, **all off by default**. Each one is turned on with one line in
`.env`. If one fails to start, Teddy says so in the console and carries on without it, so an
extra never takes the live down. Memory never starts in the simulator or the rehearsal
studio. The director and clips don't start in the rehearsal studio, where the script sets
the timing, but they do work in the simulator.

| Feature | Turn on with | What it does |
|---|---|---|
| [Operator panel](#operator-panel) | `PAINEL_ENABLED=true` | Watch and control the live from a page on your computer |
| [Viewer memory](#viewer-memory) | `MEMORIA_ENABLED=true` | Teddy recognizes returning viewers, **only those who ask** |
| [Automatic director](#automatic-director) | `DIRETOR_ENABLED=true` | Picks between small talk, challenge and group welcome from the live's pace |
| [Clip center](#clip-center) | `CORTES_ENABLED=true` | Marks the best moments in the recording and cuts the clips afterwards |

Before an important live, rehearse everything in the [rehearsal studio](#rehearsal-studio).

The character speaks Brazilian Portuguese, so the chat commands and spoken lines below are in
Portuguese.

---

## Operator panel

A page that **only this computer** can open, to follow the live and step in without touching
the code.

```
PAINEL_ENABLED=true
PAINEL_PORT=3001        # optional
PAINEL_TOKEN=           # optional: empty = a new password on every run
```

When it starts, the console prints the address with the password **once**:
`http://127.0.0.1:3001/#token=...`. Open it in your browser. The page keeps the password only
in that tab and removes it from the address bar.

**What you can do:**

| Button | Effect |
|---|---|
| Pause / Resume | The current line finishes and nothing new starts until you resume (nothing is lost) |
| Interrupt | Cuts the current line right away and takes the card and the temporary scene off the air |
| Silence / Re-enable AI | Turns the live AI off: lines fall back to the fixed phrases |
| Suspend / Resume chat | Teddy stops answering comments (gifts and follows still get thanked) |
| Challenge now | Launches a flash challenge right away |
| Next dance | Moves to the next scene in the dance rotation |

The page also shows the state of the queue, the connection, the goal and the extras that are
on (director, clips, memory).

**Security:** the panel listens only on `127.0.0.1` (it ignores `OVERLAY_HOST`), requires the
password on every request and refuses requests from other sites and other addresses. Do not
expose its port on your network. If you set `PAINEL_TOKEN`, use at least 16 random
characters. A shorter one is ignored, and Teddy generates a new one.

---

## Viewer memory

Teddy remembers viewers who **asked to be remembered** and greets them when they come back
to another live:

> "Olha quem voltou pra pista: Fulana! Terceira noite, já tem cadeira cativa!"
> ("Look who's back on the dance floor: Fulana! Third night, she's got a reserved seat!")

```
MEMORIA_ENABLED=true
MEMORIA_RETENCAO_DIAS=180   # anyone gone for longer is deleted
```

It needs **Node 22.13 or newer**, because it uses the built-in `node:sqlite` and installs
nothing. On older Node, the memory turns itself off with one console line and everything else
keeps working.

### How viewers use it

| In chat | What happens |
|---|---|
| `!lembrar` ("remember me") | Teddy saves the viewer and confirms out loud |
| `!esquecer` ("forget me") | Deletes everything about the viewer **right away** and confirms |

The comment must be **only** the command: "!lembrar please" doesn't count. A viewer who never
sends `!lembrar` is not stored at all.

### What is stored (and what isn't)

- **Stored:** a pseudonymous key (HMAC-SHA256 of the numeric TikTok id with a secret key
  that exists only on your computer), the opt-in date, first and last visit, number of lives
  and the last room.
- **Never stored:** nickname, @handle, chat text, gifts, amounts or pictures. The name Teddy
  says comes from the live event, not from the database.
- **Where:** in `%LOCALAPPDATA%\TeddyTravolta` (Windows), **outside** the project folder, so
  it doesn't end up in a cloud backup or in Git. Change it with `TEDDY_DADOS_DIR`.
- **For how long:** anyone not seen for `MEMORIA_RETENCAO_DIAS` days is deleted when Teddy
  starts.
- **Real lives only:** the simulator and the rehearsal studio never open the memory.

### Operator commands

```powershell
npm run memoria -- estatisticas                 # overall numbers (works with the live running)
npm run memoria -- esquecer --id <number>       # deletes one viewer by numeric TikTok id
npm run memoria -- apagar-tudo --confirmar      # deletes the whole memory
```

`esquecer` and `apagar-tudo` only run with Teddy **stopped**. During a live, the viewer sends
`!esquecer` instead.

### Privacy notice (LGPD / GDPR)

Whoever runs the live is the **controller** of this data, and it is your job to inform your
audience. The design relies on **consent** (viewers opt in with `!lembrar` and withdraw with
`!esquecer`), **data minimization** (only a pseudonymous key and dates) and a **retention
limit**. Even so:

- **Tell your audience.** Put a short text in your bio or live description, for example:

  > 🪩 Want Teddy to remember you in future lives? Send **!lembrar** in the chat. We keep only
  > a code that doesn't show your name or @, and the dates you came, on the live computer,
  > for up to 180 days. Send **!esquecer** at any time and everything is deleted right away.

- **The voice goes through a Microsoft service.** With or without memory, the spoken lines
  (including the nickname of whoever interacts) are sent to Edge TTS to become audio. This
  applies to the whole project, not only this feature.
- **Children and teenagers.** Brazilian law (LGPD, art. 14) and others require extra care. If
  you notice a viewer is a child, don't encourage `!lembrar`. If the viewer already opted in,
  delete the record with `!esquecer` or the operator command.
- **Deletion requests outside the chat:** use `npm run memoria -- esquecer --id <number>`.

This is project guidance, **not legal advice**. For commercial use, consult a professional.

---

## Automatic director

Without the director, Teddy strikes up conversation after every `IDLE_PROMPT_SECONDS` of
silence and launches a challenge every `CHALLENGE_EVERY_MIN`, on a fixed clock. With the
director on, he **reads the pace of the live** and decides on his own:

```
DIRETOR_ENABLED=true
```

| Pace of the live | What the director does |
|---|---|
| **Busy** (6+ comments or 3+ gifts in the last minute) | Nothing: Teddy already has plenty to answer |
| **Lots of people joining** (5+ joins in 2 min) | A group welcome that names no one, at most once every 3 min |
| **Warm** (some comments, no flood) | Launches the flash challenge once `CHALLENGE_EVERY_MIN` has passed since the last one |
| **Quiet** (or warm when no challenge is due) | Strikes up conversation after `IDLE_PROMPT_SECONDS` without interaction, same as without the director |

It acts only when the live is on air, the queue is empty and the panel hasn't paused it, and
it waits a moment after every line, so it never stacks one line on top of another.
`CHALLENGE_EVERY_MIN=0` and `IDLE_PROMPT_SECONDS=0` still turn the challenge and the small
talk off. The panel shows the pace and the last decision.

The thresholds are a starting point. After a few real lives, tune them in `src/diretor.js`
(the `RITMO` object). The director doesn't start in the rehearsal studio, where the script
sets the timing.

---

## Clip center

During the live, the clip center notes the moment of every **highlight** on the OBS
recording's clock. Afterwards, one command cuts vertical clips ready to post between lives.

```
CORTES_ENABLED=true
```

**Highlights:** big gift, challenge winner, goal reached, audience milestone and like storm.
Two of the same kind within 20 s count as one. Highlights store no names.

**During the live:**

1. In OBS, click **Start Recording**. Teddy **never** starts or stops the recording: it only
   asks OBS whether it is recording.
2. Every highlight shows up in the console (`🎬 destaque marcado em 12min05s da gravação`)
   and is saved in `%LOCALAPPDATA%\TeddyTravolta\cortes\destaques-YYYY-MM-DD.jsonl`.
3. If you forget to record, the console warns you, and the panel counts the highlight as
   "lost".

The command finds the recording from the **time of the video**, including files OBS converts
when you stop recording. Pausing the recording is fine. It shows how many highlights were left
out and why. If any of them belongs to this video, point to the file with `--destaques`: every
highlight of that recording is used.

Tip: if you record in **Hybrid MP4** (OBS 30.2+, Settings → Output → Recording → Format), the
highlights also become **chapters** inside the video file itself.

**After the live:**

```powershell
npm run cortes -- "C:\Videos\2026-12-20 21-00-00.mp4"
```

The command finds that recording's highlights and cuts 15 s before
and 12 s after each one. Nearby moments become one clip. The clips go to a folder next to the
recording, with a `legendas.txt` holding a suggested title and hashtags.

Options: `--antes 20`, `--depois 15` (seconds), `--saida <folder>` and
`--destaques <file.jsonl>` (to pick the highlights file by hand).

**Posting is always manual.** Review every clip and caption before posting. Automated mass
posting breaks TikTok's terms and puts the account at risk.

---

## Rehearsal studio

Plays a script of events on the **real** Teddy (queue, voice, overlay and, optionally, OBS),
on a schedule and with simulated failures, without TikTok. The events are built in the real
protocol format and go through the same parsing as a live, which the regular simulator
doesn't do. At the end it shows and saves a report.

```powershell
npm run ensaio -- ensaios/abertura.json            # real voice, overlay and OBS
npm run ensaio -- ensaios/rajada.json --mudo       # no sound (same timing)
npm run ensaio -- ensaios/falhas.json --sem-obs    # leaves OBS alone
npm run ensaio -- ensaios/desafio.json --seco      # no voice, no AI: fast and offline
```

`--velocidade 2` speeds the script up. Sample scripts live in `ensaios/`. Copy one and make
your own. Available steps (`tipo` field): `presente` (gift), `comentario` (comment), `likes`,
`follow`, `share`, `entrada` (join), `espectadores` (viewers), `queda` (drop), `nova_sala`
(new room), `aguardar_conexao` (wait for connection),
`aguardar_anuncio` (wait until Teddy announces the type in `de`), `voz_fora` (voice down), `desafio`
(challenge) and `ocioso` (idle). In a rehearsal only the script is in charge: Teddy doesn't
strike up conversation or launch challenges on his own, and the `ocioso` step speaks on time.

**Recommended before every live:** one rehearsal with real voice and OBS (`npm run ensaio --
ensaios/abertura.json`) to check audio, scenes and overlay.
