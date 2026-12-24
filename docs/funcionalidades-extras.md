# Funcionalidades extras

🇧🇷 Português · **[🇺🇸 English](extra-features.md)**

Quatro funcionalidades opcionais, **todas desligadas por padrão**. Cada uma liga com uma
linha no `.env` e, se der problema ao ligar, o Teddy avisa no console e segue sem ela: uma
extra nunca derruba a live. A memória nunca liga no simulador nem no ensaio. O diretor e
os cortes não ligam no ensaio, onde quem controla o tempo é o roteiro, mas funcionam no
simulador.

| Funcionalidade | Liga com | Para que serve |
|---|---|---|
| [Painel do operador](#painel-do-operador) | `PAINEL_ENABLED=true` | Ver e controlar a live numa página do seu computador |
| [Memória de espectadores](#memória-de-espectadores) | `MEMORIA_ENABLED=true` | O Teddy reconhece quem volta, **só para quem pedir** |
| [Diretor automático](#diretor-automático) | `DIRETOR_ENABLED=true` | Decide entre puxar papo, desafio e boas-vindas coletivas pelo ritmo da live |
| [Central de cortes](#central-de-cortes) | `CORTES_ENABLED=true` | Marca os melhores momentos na gravação e recorta os clipes depois |

Antes de uma live importante, ensaie tudo no [estúdio de ensaio](#estúdio-de-ensaio).

---

## Painel do operador

Uma página **só deste computador** para acompanhar a live e intervir sem mexer no código.

```
PAINEL_ENABLED=true
PAINEL_PORT=3001        # opcional
PAINEL_TOKEN=           # opcional: vazio = senha nova a cada execução
```

Ao ligar, o console mostra **uma vez** o endereço com a senha:
`http://127.0.0.1:3001/#token=...`. Abra no navegador. A página guarda a senha só na aba e a
tira da barra de endereço.

**O que dá para fazer:**

| Botão | Efeito |
|---|---|
| Pausar / Retomar | A fala atual termina e nada novo começa até retomar (nada é perdido) |
| Interromper | Corta a fala atual na hora e tira o card e a cena temporária do ar |
| Silenciar / Reativar IA | Desliga a IA ao vivo: as falas voltam para as frases fixas |
| Suspender / Retomar chat | O Teddy para de responder comentários (presentes e follows seguem) |
| Desafio agora | Lança um desafio-relâmpago na hora |
| Próxima dança | Passa para a próxima cena do rodízio de danças |

A página também mostra o estado da fila, da conexão, da meta e das extras ligadas (diretor,
cortes, memória).

**Segurança:** o painel só escuta em `127.0.0.1` (ignora `OVERLAY_HOST`), exige a senha em
todo pedido e recusa pedidos vindos de outros sites e de outros endereços. Não exponha a
porta na rede. Se definir `PAINEL_TOKEN`, use pelo menos 16 caracteres aleatórios. Senha
curta é ignorada, e o Teddy gera uma nova.

---

## Memória de espectadores

O Teddy lembra de quem **pediu para ser lembrado** e cumprimenta essa pessoa quando ela
volta em outra live:

> "Olha quem voltou pra pista: Fulana! Terceira noite, já tem cadeira cativa!"

```
MEMORIA_ENABLED=true
MEMORIA_RETENCAO_DIAS=180   # quem sumir por mais tempo é apagado
```

Precisa do **Node 22.13 ou mais novo**, porque usa o `node:sqlite` embutido, sem instalar
nada. Em Node mais antigo a memória se desliga com uma linha no console, e o resto funciona.

### Como o público usa

| No chat | O que acontece |
|---|---|
| `!lembrar` | O Teddy anota a pessoa e confirma por voz ("Anotado! Na próxima live eu lembro de você") |
| `!esquecer` | Apaga tudo sobre a pessoa **na hora** e confirma ("Apaguei tudo, pista limpa") |

O comentário precisa ser **só** o comando. "!lembrar por favor" não conta. Quem nunca
mandar `!lembrar` não é guardado de forma nenhuma.

### O que é guardado (e o que não é)

- **Guardado:** uma chave pseudônima (HMAC-SHA256 do id numérico do TikTok com uma chave
  secreta que só existe no seu computador), a data da adesão, a primeira e a última vez,
  o número de lives e a última sala.
- **Nunca guardado:** apelido, @, texto do chat, presentes, valores e foto. O nome que o
  Teddy fala vem do evento da hora, não do banco.
- **Onde:** em `%LOCALAPPDATA%\TeddyTravolta` (Windows), **fora** da pasta do projeto,
  para não ir parar em backup na nuvem nem no Git. Troque com `TEDDY_DADOS_DIR`.
- **Por quanto tempo:** quem não aparece há `MEMORIA_RETENCAO_DIAS` dias é apagado quando o
  Teddy inicia.
- **Só lives reais:** simulador e ensaio nunca abrem a memória.

### Comandos do operador

```powershell
npm run memoria -- estatisticas                 # números gerais (funciona com a live rodando)
npm run memoria -- esquecer --id <número>       # apaga uma pessoa pelo id numérico do TikTok
npm run memoria -- apagar-tudo --confirmar      # apaga a memória inteira
```

`esquecer` e `apagar-tudo` só rodam com o Teddy **desligado**. Com a live no ar, o caminho é
a pessoa mandar `!esquecer`.

### Aviso de privacidade (LGPD)

Quem faz a live é o **controlador** desses dados, e cabe a você informar o público. O
desenho se apoia no **consentimento** (a pessoa pede com `!lembrar` e revoga com
`!esquecer`), na **minimização** (só uma chave pseudônima e datas) e em **prazo de
retenção**. Ainda assim:

- **Avise o público.** Ponha um texto curto na bio ou na descrição da live, por exemplo:

  > 🪩 Quer que o Teddy lembre de você nas próximas lives? Mande **!lembrar** no chat.
  > Guardamos só um código que não mostra seu nome nem seu @, e as datas em que você
  > veio, no computador da live, por até 180 dias. Mande **!esquecer** a qualquer momento e tudo é apagado na hora.

- **A voz passa por um serviço da Microsoft.** Com ou sem memória, as frases faladas
  (incluindo o apelido de quem interage) são enviadas ao Edge TTS para virar áudio. Isso
  vale para o projeto inteiro, não só para esta funcionalidade.
- **Crianças e adolescentes.** A LGPD exige cuidado redobrado (art. 14). Se perceber que
  alguém é criança, não incentive o `!lembrar`. Se a pessoa já tiver aderido, apague o
  registro com `!esquecer` ou com o comando do operador.
- **Pedidos de exclusão por fora do chat:** use `npm run memoria -- esquecer --id <número>`.

Isto é orientação de projeto, **não é aconselhamento jurídico**. Para uso comercial,
consulte um profissional.

---

## Diretor automático

Sem o diretor, o Teddy puxa papo a cada `IDLE_PROMPT_SECONDS` de silêncio e lança um desafio
a cada `CHALLENGE_EVERY_MIN`, em horário fixo. Com o diretor ligado, ele passa a **ler o
ritmo da live** e decide sozinho:

```
DIRETOR_ENABLED=true
```

| Ritmo da live | O que o diretor faz |
|---|---|
| **Agitado** (6+ comentários ou 3+ presentes no último minuto) | Nada. O Teddy já tem o que responder |
| **Muita gente entrando** (5+ entradas em 2 min) | Boas-vindas coletivas, sem citar nomes ("A pista encheu! Manda um oi no chat!"), no máximo uma a cada 3 min |
| **Morno** (tem comentário, sem enxurrada) | Lança o desafio-relâmpago quando já passou `CHALLENGE_EVERY_MIN` desde o último |
| **Parado** (ou morno fora da vez do desafio) | Puxa papo depois de `IDLE_PROMPT_SECONDS` sem interação, como sem o diretor |

Ele só age com a live no ar, a fila vazia e sem pausa do painel, e dá um respiro depois de
cada fala, então nunca empilha uma fala sobre outra. `CHALLENGE_EVERY_MIN=0` e
`IDLE_PROMPT_SECONDS=0` continuam desligando o desafio e o puxar papo. O painel mostra o
ritmo e a última decisão.

Os limiares são um ponto de partida. Depois de algumas lives reais, ajuste-os em
`src/diretor.js` (objeto `RITMO`). O diretor não liga no ensaio, porque lá quem controla o
tempo é o roteiro.

---

## Central de cortes

Durante a live, a central anota o instante de cada **momento bom** no tempo da gravação do
OBS. Depois, um comando recorta os clipes verticais prontos para postar entre as lives.

```
CORTES_ENABLED=true
```

**Momentos marcados:** presentão, vencedor do desafio, meta batida, marco de audiência e
chuva de likes. Dois iguais em 20 s viram um só. Os destaques não guardam nomes.

**Durante a live:**

1. No OBS, clique em **Iniciar gravação**. O Teddy **nunca** inicia nem para a gravação,
   ele só pergunta ao OBS se está gravando.
2. Cada destaque aparece no console (`🎬 destaque marcado em 12min05s da gravação`) e fica
   em `%LOCALAPPDATA%\TeddyTravolta\cortes\destaques-AAAA-MM-DD.jsonl`.
3. Se esquecer de gravar, o console avisa, e o destaque conta como "perdido" no painel.

O comando acha a gravação pelo **horário do vídeo**, inclusive em arquivo convertido pelo OBS
ao parar de gravar. Pausar a gravação não atrapalha. Ele mostra quantos destaques ficaram de
fora e por quê. Se algum for deste vídeo, indique o arquivo com `--destaques`: todos os
daquela gravação são usados.

Dica: com a gravação em **MP4 híbrido** (OBS 30.2+, em Configurações → Saída → Gravação →
Formato), os destaques também viram **capítulos** dentro do próprio arquivo de vídeo.

**Depois da live:**

```powershell
npm run cortes -- "C:\Videos\2026-12-20 21-00-00.mp4"
```

O comando acha os destaques daquela gravação e recorta 15 s antes e
12 s depois de cada um. Momentos próximos viram um clipe só. Os clipes vão para uma pasta
ao lado da gravação, com um `legendas.txt` com título e hashtags sugeridos.

Opções: `--antes 20`, `--depois 15` (segundos), `--saida <pasta>` e
`--destaques <arquivo.jsonl>` (para escolher o arquivo de destaques na mão).

**A postagem é sempre manual.** Revise cada clipe e cada legenda antes de postar. Automatizar
a postagem em massa viola os termos do TikTok e arrisca a conta.

---

## Estúdio de ensaio

Toca um roteiro de eventos no Teddy **de verdade** (fila, voz, overlay e, se quiser, OBS),
com hora marcada e falhas simuladas, sem precisar do TikTok. Os eventos são montados no
formato real do protocolo e passam pela mesma leitura da live, o que o simulador comum não
faz. No fim, mostra e salva um relatório.

```powershell
npm run ensaio -- ensaios/abertura.json            # voz real, overlay e OBS de verdade
npm run ensaio -- ensaios/rajada.json --mudo       # sem som (o ritmo é o mesmo)
npm run ensaio -- ensaios/falhas.json --sem-obs    # sem mexer no OBS
npm run ensaio -- ensaios/desafio.json --seco      # sem voz e sem IA: rápido e offline
```

`--velocidade 2` acelera o roteiro. Os roteiros de exemplo ficam em `ensaios/`. Copie um
deles e monte o seu. Passos disponíveis (campo `tipo`): `presente`, `comentario`, `likes`,
`follow`, `share`, `entrada`, `espectadores`, `queda`, `nova_sala`, `aguardar_conexao`,
`aguardar_anuncio` (espera o Teddy anunciar o tipo indicado em `de`),
`voz_fora`, `desafio` e `ocioso`. No ensaio, só o roteiro manda: o Teddy não puxa papo nem
lança desafio sozinho, e o passo `ocioso` fala na hora marcada.

**Recomendado antes de cada live:** um ensaio com voz e OBS de verdade (`npm run ensaio --
ensaios/abertura.json`) para conferir áudio, cenas e overlay.
