# Third-party notices

🇺🇸 English · **[🇧🇷 Português](#-português)**

This repository's own code is licensed under the [MIT License](LICENSE). It **does not
include** third-party code: `npm install` downloads the dependencies below separately, each
under its own license. This file summarizes them for convenience. It is not legal advice,
and the license text in each package is what applies.

## ⚠️ AGPL-3.0: `tiktok-live-connector`

[`tiktok-live-connector`](https://github.com/zerodytrash/TikTok-Live-Connector), which
reads the live events, is licensed under **AGPL-3.0-only**. In practice:

- **Using it as is**, to run your own live, places no extra obligation on you.
- If you **modify that library** and distribute it, or let other people interact with the
  modified version over a network (for example, offering it as a hosted service), the
  AGPL requires you to make the **source code of your modified version** available to them
  under the same license.
- Shipping this project together with the library, such as a bundle with `node_modules`
  or an installer, means distributing AGPL code. Check its terms first.

The MIT code in this repository stays MIT. The AGPL applies to the library and to works
based on it. When in doubt about your case, consult a professional.

## npm dependencies (production)

Direct dependencies:

| Package | License | Purpose |
|---|---|---|
| [tiktok-live-connector](https://github.com/zerodytrash/TikTok-Live-Connector) | **AGPL-3.0-only** | TikTok LIVE events (unofficial API) |
| [msedge-tts](https://github.com/Migushthe2nd/MsEdgeTTS) | MIT | Edge TTS voice client |
| [obs-websocket-js](https://github.com/obs-websocket-community-projects/obs-websocket-js) | MIT | OBS control |
| [express](https://github.com/expressjs/express) | MIT | Overlay and panel server |
| [ws](https://github.com/websockets/ws) | MIT | Overlay WebSocket |
| [dotenv](https://github.com/motdotla/dotenv) | BSD-2-Clause | Loads `.env` |

Transitive dependencies (about 125 packages, counted with `npm ls --omit=dev --all` on
2026-12-20): mostly **MIT**, plus ISC, BSD-2-Clause, BSD-3-Clause, 0BSD, Apache-2.0
(`rxjs`, `@bufbuild/protobuf`, the latter also BSD-3-Clause) and MIT OR CC0-1.0. Apart
from `tiktok-live-connector`, none is copyleft.

To list them yourself after installing:

```powershell
npm ls --omit=dev --all
```

Development-only tools (ESLint, TypeScript, `tiktok-live-proto` for the tests) are not
needed to run the project and are not distributed with it.

## External programs and services (not included)

These are installed or used separately, each under its own license or terms:

| Item | License / terms | Note |
|---|---|---|
| [Node.js](https://nodejs.org) | MIT | Runtime (22+) |
| [FFmpeg](https://ffmpeg.org/legal.html) (`ffmpeg`, `ffplay`, `ffprobe`) | LGPL-2.1+ or GPL-2.0+, depending on the build | Called as separate programs, never linked |
| [OBS Studio](https://obsproject.com) | GPL-2.0+ | Controlled over its WebSocket |
| [Ollama](https://ollama.com) | MIT | Optional local LLM. **Each model has its own license**: check the one you download |
| Microsoft Edge TTS | Microsoft's terms of service | Online service: the spoken lines are sent to it. Used through an unofficial client |
| TikTok LIVE | [TikTok's terms](https://www.tiktok.com/legal) | The event API is unofficial and may change without notice. This project is not affiliated with TikTok |

## The character's media

Videos, music and images are **not distributed** (`assets/` is not versioned). If you
generate your own with AI tools (Flow/Veo, Suno…), follow each tool's terms. For a
monetized live, that usually means a commercial plan. Never use well-known songs. See
[docs/creating-the-media.md](docs/creating-the-media.md).

---

## 🇧🇷 Português

O código deste repositório é [MIT](LICENSE) e **não inclui** código de terceiros: o
`npm install` baixa as dependências à parte, cada uma com a sua licença. Este arquivo é um
resumo de conveniência. Não é aconselhamento jurídico, e vale o texto da licença de cada
pacote.

### ⚠️ AGPL-3.0: `tiktok-live-connector`

A biblioteca que lê os eventos da live,
[`tiktok-live-connector`](https://github.com/zerodytrash/TikTok-Live-Connector), é
**AGPL-3.0-only**. Na prática:

- **Usar como está**, para fazer a sua própria live, não traz obrigação extra.
- Se você **modificar essa biblioteca** e distribuir a versão modificada, ou deixar outras
  pessoas usarem essa versão pela rede (por exemplo, como serviço hospedado), a AGPL exige
  disponibilizar a elas o **código-fonte da versão modificada**, na mesma licença.
- Distribuir este projeto junto com a biblioteca (um pacote com `node_modules` ou um
  instalador) é distribuir código AGPL. Confira as obrigações antes.

O código MIT deste repositório continua MIT. A AGPL vale para a biblioteca e para obras
baseadas nela. Na dúvida sobre o seu caso, consulte um profissional.

### Dependências npm (produção)

As diretas estão na tabela em inglês acima. As indiretas são cerca de 125 pacotes,
contados em 20/12/2026, quase todos **MIT**, além de ISC, BSD-2-Clause, BSD-3-Clause,
0BSD, Apache-2.0 e MIT OR CC0-1.0. Fora a `tiktok-live-connector`, nenhuma é copyleft.
Para listar todas, rode `npm ls --omit=dev --all`.

### Programas e serviços externos (não incluídos)

Cada um tem a sua licença ou os seus termos:

- **Node.js**: MIT.
- **FFmpeg**: LGPL ou GPL, conforme a compilação. É chamado como programa separado.
- **OBS Studio**: GPL-2.0+.
- **Ollama**: MIT, mas cada modelo tem a sua própria licença.
- **Edge TTS**: termos da Microsoft. As frases faladas são enviadas a esse serviço.
- **TikTok**: termos do TikTok. A API de eventos não é oficial, e o projeto não é afiliado
  ao TikTok.

### Mídias do personagem

Vídeos, músicas e imagens **não são distribuídos**. Se você gerar os seus com IA (Flow/Veo,
Suno…), siga os termos de cada ferramenta; para live monetizada, normalmente é preciso
plano comercial. Nunca use músicas conhecidas. Veja
[docs/criando-as-midias.md](docs/criando-as-midias.md).
