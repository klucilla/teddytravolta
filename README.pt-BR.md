# 🐻🕺 Teddy Travolta Live

**[🇺🇸 English](README.md)** · 🇧🇷 Português

**Live interativa para TikTok com um personagem de IA que reage ao público em tempo real.**

<p align="center">
  <img src="docs/media/challenge.jpg" width="270" alt="Overlay em ação: card do desafio-relâmpago, barra de meta e banner de instruções sobre o urso dançando">
</p>
<!-- DEMO: GIF animado + mais fotos de ação em breve (regenerados no modo simulador) -->

Um urso de pelúcia estilo *Saturday Night Fever* dança numa boate anos 70 e:

- 🔊 **Agradece presentes pelo nome**, com voz em português (TTS gratuito, sem API key)
- 💬 **Responde os comentários do chat por voz**, usando IA local (Ollama)
- 🎬 **Troca de cena no OBS sozinho** — comemora, conversa, brinda no bar, faz moonwalk
- ✨ **Overlay animado** com cards de agradecimento, metas e desafios pro público

> Este repositório traz **todo o código** do sistema. Os vídeos, músicas e imagens do
> personagem **não são distribuídos** — você cria os seus com ferramentas de IA seguindo
> o guia [docs/criando-as-midias.md](docs/criando-as-midias.md). Sirva-se do método e
> crie o SEU personagem!

---

## Como funciona

```
TikTok Live ──► tiktok.js ──► orquestracao.js ──► queue.js ──┬─► TTS + áudio (Edge TTS)
(eventos)       (normaliza)   (sessão, meta,      (fila com  ├─► OBS (troca de cenas)
                              desafio, extras)    prioridade)└─► Overlay (cards/metas)
```

Tudo passa por uma **fila sequencial**: um agradecimento por vez, os áudios nunca se
sobrepõem, e a cena temporária só volta para a dança quando a fala termina (a boca do
personagem no vídeo se mexe junto com a voz — ilusão de fala estilo VTuber).

| Evento na live | Reação do Teddy |
|---|---|
| 🎁 Presente pequeno (1–99 coins) | Frase curta + cena de comemoração |
| 🎁 Presente grande (100+ coins) | **Vinheta cantada** + frase longa + card dourado pulsante |
| 💬 Comentário | Resposta por voz gerada pela IA local (com moderação automática) |
| ➕ Follow | Boas-vindas ao time, cena de conversa |
| 🔁 Compartilhamento | Brinde de martini na cena do bar |
| ❤️ Rajada de likes | Moonwalk |
| 👋 Entrada na sala | Boas-vindas (com freio configurável) |
| 🔂 Quem volta *(opcional, por adesão)* | "Olha quem voltou pra pista! Terceira noite!" (para quem mandou `!lembrar`) |
| 👥 Marcos de audiência | "Já somos X na pista!" |
| 😴 Ninguém interagindo | O Teddy puxa papo sozinho (IA) |
| 🎯 Meta da live batida | Comemoração + barra de progresso no overlay |
| ⚡ Desafio-relâmpago | "O 1º que mandar 🌹 no chat ganha um salve!" — e o vencedor ganha mesmo |

## Stack

- **Node.js 22+** (ESM) · [tiktok-live-connector](https://github.com/zerodytrash/TikTok-Live-Connector) (eventos da live)
- **msedge-tts** — voz pt-BR gratuita (Edge TTS, sem API key)
- **obs-websocket-js v5** — controle do OBS · **express + ws** — overlay
- **ffmpeg/ffplay** — áudio e pós-produção de vídeo
- **Ollama** *(opcional)* — IA local para frases variadas e respostas ao chat
- **node:sqlite** *(embutido no Node, opcional)* — memória de espectadores, sem instalar nada

## Requisitos

- Windows 10/11 (o player de áudio usa ffplay com fallback nativo do Windows)
- [Node.js 22+](https://nodejs.org) (o Node 24 LTS é o recomendado; dependências da `tiktok-live-connector` 2.4 exigem 22+; a memória de espectadores, opcional, exige 22.13+)
- [OBS Studio 30+](https://obsproject.com) (WebSocket já vem embutido)
- ffmpeg: `winget install Gyan.FFmpeg.Essentials`
- *(Opcional)* [Ollama](https://ollama.com) com `ollama pull gemma4:12b` (placa de 12 GB ou mais) ou `ollama pull qwen2.5:7b-instruct` (mais leve)

## Instalação

```powershell
git clone https://github.com/klucilla/teddytravolta.git
cd teddytravolta
npm install
Copy-Item .env.example .env
# edite o .env (usuário do TikTok, senha do OBS, flags)
```

## 1) Crie as mídias do seu personagem

O repositório não inclui vídeos/músicas/imagens. Siga o guia completo:

➡️ **[docs/criando-as-midias.md](docs/criando-as-midias.md)** — imagem mestra,
prompts prontos para o Google Flow/Veo (com as travas anti-zoom e anti-morphing),
pós-produção com ffmpeg (marca d'água, loop ping-pong) e música/vinheta no Suno.

Ao final você terá `assets/videos/*.mp4` e `assets/musica/*.mp3`.

## 2) Configure o OBS

**O jeito rápido:** no OBS, ligue Ferramentas → Configurações do Servidor WebSocket →
**Ativar** e copie a senha para `OBS_PASSWORD` no `.env`. Depois rode:

```powershell
npm run obs:montar
```

Ele cria um perfil vertical (1080×1920) e uma coleção de cenas chamados **Teddy Travolta**,
com o vídeo de cada cena, o overlay, a música a -18 dB e a captura do som do computador (é
por ela que a voz entra na live). Não mexe nos perfis e coleções que você já tem, e pode
rodar de novo quando quiser: só completa o que faltar. O microfone fica por sua conta.

**Ou monte à mão:**

**Vídeo vertical:** Configurações → Vídeo → Base e Saída = `1080x1920`.

**Cenas** (os nomes são configuráveis no `.env`):

| Cena | Vídeo | Uso |
|---|---|---|
| `danca_loop` | danca_loop.mp4 | Padrão (fica no ar; com `danca_loop2/3` o sistema alterna sozinho) |
| `comemoracao` | comemoracao.mp4 | Presentes, metas e marcos |
| `fala` | fala.mp4 | Comentários, follows e falas de engajamento |
| `bar` | bar.mp4 | Compartilhamentos |
| `boasvindas` | boasvindas.mp4 | Entradas na sala |
| `moonwalk` | moonwalk.mp4 | Rajadas de likes (+ rodízio de dança, se listado em `OBS_SCENE_DANCE`) |

Para **cada cena**: `+` em Fontes → **Fonte de mídia** com o vídeo (**Repetir** ✔) →
**Navegador** com `http://localhost:3000` (1080×1920, acima do vídeo; use *Adicionar
existente* a partir da segunda cena).

**Música de fundo:** Fonte de mídia `musica` com seu MP3 — **Repetir** ✔ e
**desmarque** "Reiniciar reprodução quando a fonte ficar ativa" (é o que faz a música
atravessar as trocas de cena sem recomeçar). Adicione a mesma fonte em todas as cenas,
no fundo da lista, com volume ~-18 dB no mixer.

**WebSocket:** Ferramentas → Configurações do Servidor WebSocket → **Ativar** →
copie a senha para `OBS_PASSWORD` no `.env`.

> Se o OBS estiver fechado, o sistema continua funcionando (áudio + overlay) e
> reconecta sozinho a cada 5s.

**Cena escolhida à mão:** se você trocar o OBS para uma cena que não é do Teddy
(abertura, intervalo, "volto já"), o sistema percebe e **para de trocar as cenas
sozinho**: nada de rodízio de danças nem de comemoração por cima da sua cena. A voz e o
overlay continuam. A automação volta quando você escolher de novo uma cena do Teddy (as
de dança ou as listadas no `.env`).

## 3) Rode

**Simulador (teste sem live) — comece por aqui:**

```powershell
npm run simulador
```

Gera uma live falsa completa: presentes, comentários, entradas, rajadas, momentos
calmos, marcos de audiência. Você ouve o personagem, vê as cenas trocando e os cards
no overlay — sem precisar estar ao vivo. Uns 10 minutos mostram todos os recursos ligados,
inclusive desafio vencido e meta batida (com `META_TARGET` até 12).

**Conferência (antes de cada live):** `npm run checar` verifica o `.env`, o OBS (resolução,
cenas, vídeos, overlay e captura da voz), a voz, a IA e o FFmpeg, e diz o que arrumar. Não
muda nada nem conecta no TikTok.

**Ensaio (antes de cada live):** o `npm run ensaio` toca um roteiro de eventos no formato
real do TikTok, com voz, overlay e OBS de verdade e falhas simuladas, e no fim mostra um
relatório. Veja o [estúdio de ensaio](docs/funcionalidades-extras.md#estúdio-de-ensaio).

**Live real:**

1. No `.env`: `SIMULATOR=false` e `TIKTOK_USERNAME=seu_usuario` (sem @)
2. Inicie a live no TikTok (o conector precisa da live aberta)
3. `npm start`

Se a conexão com a live cair, o sistema reconecta sozinho e continua tentando (10s,
20s, 40s… até 1 minuto entre as tentativas). No começo da live, o console mostra o
formato do 1º evento de cada tipo: se o TikTok ou a biblioteca mudarem o formato, dá
para ver na hora.

Também dá para **iniciar o programa antes de abrir a live**: ele espera e conecta
sozinho quando a live começar (`TIKTOK_WAIT_FOR_LIVE=true`, o padrão). Enquanto a live
estiver fechada ou caída, o Teddy não puxa papo nem lança desafio.

Se você encerrar uma live e abrir **outra** sem fechar o programa, ele percebe que é uma
sala nova e zera a meta, os agradecimentos e os contadores. Se for só uma queda e volta
na **mesma** live, tudo é mantido.

**Se a voz cair no meio da live** (Edge TTS fora do ar), o sistema para de insistir por
até 1 minuto e usa **falas genéricas de reserva** ("Valeu pelo presente, você é demais!"),
geradas e guardadas no cache enquanto a voz funcionava. O card e a cena continuam
normais.

**Transmitindo para o TikTok:** se sua conta tem acesso RTMP, pegue a chave em
`livecenter.tiktok.com/producer` (ela muda a cada transmissão) e use em OBS →
Configurações → Transmissão → Personalizado. Sem chave, o plano B é o **TikTok LIVE
Studio**: no OBS clique em *Iniciar câmera virtual* e, no LIVE Studio, adicione a
câmera "OBS Virtual Camera" (1080×1920) com captura do som do sistema.

## IA local (opcional, recomendada)

Com `LLM_ENABLED=true` e o Ollama rodando (recomendado: `gemma4:12b`; mais leve: `qwen2.5:7b-instruct`):

- **Frases variadas**: cada agradecimento é único, no personagem (nada de lista repetida)
- **Chat com voz**: o Teddy responde comentários, com **moderação em três camadas**:
  um filtro determinístico barra links, spam e palavrões (inclusive disfarçados, como
  "p0rra"); depois a IA classifica o comentário (ofensa, ódio, sexual, ameaça, golpe,
  política, tentativa de manipular o urso...) e só os liberados ganham resposta; e a
  resposta passa pelo mesmo filtro antes de virar voz. Se a IA não conseguir classificar,
  ele não responde. Nenhum filtro é perfeito: fique de olho no chat.
  O **apelido** de quem interage também é filtrado: nome ofensivo ou de spam vira
  "amigo". Um comentário pendente por pessoa, e o freio é configurável
- **Falas de engajamento**: nos momentos parados, ele puxa papo com o público
- O modelo é pré-aquecido no start e mantido em memória (`LLM_KEEP_ALIVE`); se o
  Ollama cair, tudo volta ao fallback de frases fixas sem quebrar, e a IA fica em pausa
  por 30s para a fila não esperar o timeout a cada evento

## Funcionalidades extras (opcionais)

Todas desligadas por padrão. Cada uma liga com uma linha no `.env`. Guia completo:
[docs/funcionalidades-extras.md](docs/funcionalidades-extras.md).

| Funcionalidade | Liga com | O que faz |
|---|---|---|
| 🎛 Painel do operador | `PAINEL_ENABLED=true` | Página só do seu computador, com senha: pausar, interromper a fala, silenciar a IA, lançar desafio, ver a fila |
| 🧠 Memória de espectadores | `MEMORIA_ENABLED=true` | Quem manda `!lembrar` no chat é cumprimentado ao voltar ("terceira noite, cadeira cativa!"); `!esquecer` apaga na hora |
| 🎬 Diretor automático | `DIRETOR_ENABLED=true` | Lê o ritmo da live: com o chat agitado fica quieto, com muita gente entrando faz boas-vindas coletivas, com o chat morno lança desafio, com o chat parado puxa papo |
| ✂️ Central de cortes | `CORTES_ENABLED=true` | Com o OBS gravando, marca os melhores momentos. Depois, `npm run cortes -- <gravação.mp4>` recorta os clipes verticais com legenda sugerida |

## Configuração (.env)

Veja o [.env.example](.env.example) — todas as opções estão comentadas. Destaques:

| Variável | O que faz |
|---|---|
| `SIMULATOR` | `true` = live falsa para testar tudo |
| `OBS_SCENE_DANCE` | Uma ou várias cenas de dança separadas por vírgula (rodízio automático) |
| `WELCOME_EVERY` | Boas-vindas a cada N entradas (evita metralhadora de "bem-vindo") |
| `LIKES_THRESHOLD` | Likes acumulados por pessoa para disparar o moonwalk |
| `META_TYPE` / `META_TARGET` | Meta da live (seguidores ou coins) com barra no overlay |
| `CHALLENGE_EVERY_MIN` | Frequência do desafio-relâmpago |
| `LLM_*` | IA local: modelo, timeouts, moderação de comentários |
| `PAINEL_*`, `MEMORIA_*`, `DIRETOR_ENABLED`, `CORTES_ENABLED` | [Funcionalidades extras](docs/funcionalidades-extras.md) (desligadas por padrão) |
| `TEDDY_DADOS_DIR` | Pasta dos dados locais (padrão: `%LOCALAPPDATA%\TeddyTravolta`, fora do projeto) |

As opções documentadas como "0 desliga" (`WELCOME_EVERY`, `IDLE_PROMPT_SECONDS`,
`MILESTONE_EVERY`, `CHALLENGE_EVERY_MIN`, `DANCE_ROTATE_SECONDS`,
`QUEUE_DROP_WELCOME_AFTER`) aceitam `0` de verdade a partir da v1.1.0.

## ⚠️ Avisos importantes

- **Política do TikTok sobre conteúdo pré-gravado:** lives compostas só de vídeo em
  loop podem ser penalizadas (presentes suspensos / alcance restrito). Este sistema
  mitiga com respostas de IA ao vivo, rodízio de cenas e eventos dinâmicos — mas a
  melhor defesa é **participar da live de verdade** (falar ao microfone, interagir).
  Use por sua conta e risco, respeitando as diretrizes da plataforma.
- **Direitos autorais de música:** live monetizada = uso comercial. Não use músicas
  conhecidas (nem instrumentais/covers). Gere trilhas originais (Suno com plano
  comercial) ou use royalty-free (Pixabay Music).
- **Local por padrão:** o servidor do overlay escuta só em `127.0.0.1` (defina
  `OVERLAY_HOST` apenas se o OBS rodar em outra máquina da sua rede), e o WebSocket
  dele só aceita a própria página do overlay, não outros sites abertos no navegador (se usar
  `OVERLAY_HOST`, defina também `OVERLAY_TOKEN`). O painel do operador fica sempre em
  `127.0.0.1`, com senha. **Nunca
  exponha o WebSocket do OBS (porta 4455) à internet**, e mantenha seu `.env`
  privado — ele guarda a senha do OBS. Veja o [SECURITY.md](SECURITY.md).
- **Privacidade (LGPD):** a voz é gerada pelo Edge TTS, um serviço da Microsoft, então as
  frases faladas, incluindo o apelido de quem interage, saem do seu computador. A memória
  de espectadores (desligada por padrão) só guarda quem pede com `!lembrar`, como código
  pseudônimo e datas, e `!esquecer` apaga na hora. Quem faz a live é o responsável pelos
  dados e deve avisar o público. Veja o
  [aviso de privacidade](docs/funcionalidades-extras.md#aviso-de-privacidade-lgpd).
- Este projeto não é afiliado ao TikTok. A API de eventos usada pela
  `tiktok-live-connector` não é oficial e pode mudar sem aviso.

## Solução de problemas

| Problema | Solução |
|---|---|
| `o serviço de voz falhou (…); tentativa 2 de 3` | O Edge TTS está lento para essa voz e derruba o pedido. O Teddy insiste sozinho; se não der, usa uma fala pronta sem o nome da pessoa. Se for constante, teste outra `TTS_VOICE` (a lentidão costuma ser de uma voz só) |
| Sem áudio | Confira o dispositivo de saída padrão do Windows; rode `npm run test:tts` |
| `Edge TTS WebSocket error: Unexpected server response: 403` | A Microsoft mudou o protocolo do Edge TTS e recusa versões antigas da `msedge-tts`. Atualize o projeto (`git pull` + `npm install`; a v1.1.1 exige a 2.1.1+). Se voltar a acontecer, `npm update msedge-tts` |
| `spawn ffmpeg ENOENT` ou "ffplay não encontrado" | O FFmpeg não está no PATH. Reinstale com `winget install Gyan.FFmpeg.Essentials` e abra um terminal novo. Sem ele o sistema roda, mas sem bordão e sem medir a duração das falas |
| `OBS indisponível (ECONNREFUSED)` | OBS fechado ou WebSocket desativado |
| Não conecta na live | Com `TIKTOK_WAIT_FOR_LIVE=true` ele fica esperando a live abrir ("ainda não está no ar"). Se não conectar mesmo com a live aberta, confira o `TIKTOK_USERNAME` (sem @). "não respondeu" quer dizer que o serviço não deu resposta, e não que a live está fechada: o Teddy tenta de novo sozinho |
| Overlay em branco no OBS | Rode o sistema antes, ou botão direito na fonte → **Atualizar** |
| Comentários ignorados pela IA | O console diz o motivo: Ollama fechado, modelo não instalado (`ollama pull`), resposta vazia ou comentário barrado pela moderação. Se for lentidão, veja `LLM_TIMEOUT_MS`/`LLM_KEEP_ALIVE` |
| O OBS fecha ao mudar a resolução por comando | Defeito do OBS 32.1.2 com `SetVideoSettings`. O `npm run obs:montar` contorna; outros programas que usam esse comando não |
| Likes não disparam o moonwalk | Até a v1.0.0 cada lote de likes contava como 1 (atualize). O TikTok também envia likes de forma imprevisível, e o acúmulo por pessoa zera após 5 min sem curtir; por isso o moonwalk também entra no rodízio de danças |
| Na live real o Teddy não responde o chat, agradece o mesmo presente várias vezes ou não toca a vinheta no presentão | Era o formato novo da `tiktok-live-connector` 2.4, lido errado até a v1.0.0. Atualize para a v1.1.0 (`git pull` + `npm install`) |
| Desafio vencido por quem não participou | Desde a v1.1.0 vale só o comentário que é **só** o gatilho ("TEDDY!!!" vale; "boa noite Teddy" não) |
| `memória desligada` citando `node:sqlite` | O seu Node é anterior ao 22.13. Atualize o Node (o 24 LTS é o recomendado); o resto funciona sem a memória |
| O endereço do painel não aparece, ou `painel desligado: não consegui abrir a porta` | Falta `PAINEL_ENABLED=true`, ou outro programa usa a `PAINEL_PORT` (3001): troque a porta. Só o painel desliga; a live continua |
| `destaque não marcado (…)` | A central de cortes só marca destaques com o OBS conectado e gravando. A mensagem diz o motivo: OBS desconectado, gravação pausada ou sem gravação. Clique em **Iniciar gravação** no OBS (o Teddy nunca inicia) |

## Testes

```powershell
npm run verificar     # tudo: lint + checagem de tipos + testes (o mesmo que o CI roda)
npm test              # só os testes automáticos
npm run lint          # ESLint
npm run check:tipos   # checagem de tipos do JavaScript (via JSDoc, com TypeScript)
```

O `npm test` monta os eventos da live a partir do esquema **instalado** da
`tiktok-live-connector` e falha se ele tiver mudado, e também cria a **conexão real** da
biblioteca (sem rede). Rode depois de qualquer atualização de dependências: o simulador
não percebe esse tipo de quebra. Há ainda cenários de ponta a ponta (rajada de presentes,
desafio, troca de live, 8 horas de eventos) com a voz e o OBS simulados em memória, e os
roteiros de exemplo do ensaio (`ensaios/`) também rodam como teste (sem voz e acelerados).

Testes manuais, módulo por módulo:

```powershell
npm run test:tiktok   # simulador de eventos (sem áudio)
npm run test:tts      # gera e cacheia um áudio
npm run test:queue    # fila completa: eventos -> TTS -> áudio
npm run test:obs      # conexão/reconexão com o OBS
```

## Histórico de versões

Veja o [CHANGELOG.md](CHANGELOG.md).

## Licença

[MIT](LICENSE) — use, adapte e crie o seu personagem. 🕺

**Atenção às licenças das dependências:** o código deste repositório é MIT, mas ele usa a
[`tiktok-live-connector`](https://github.com/zerodytrash/TikTok-Live-Connector), que é
**AGPL-3.0**. O repositório não inclui o código dela (o `npm install` baixa à parte), mas
quem distribuir ou oferecer como serviço uma versão modificada do conjunto deve conferir as
obrigações da AGPL para essa parte. Isto não é aconselhamento jurídico. Detalhes de cada
dependência e ferramenta externa: [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

---

Feito com Node.js, ffmpeg, muita IA generativa e amor pela pista de dança. 🪩
