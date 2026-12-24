import dotenv from 'dotenv';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// Nos testes automáticos valem os padrões: com o .env de quem roda, o resultado mudava de uma
// máquina para outra, e um teste poderia usar a senha e os endereços de verdade.
if (!process.env.NODE_TEST_CONTEXT) dotenv.config();

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const bool = (v, def = false) =>
  v === undefined ? def : ['true', '1', 'sim', 'yes'].includes(String(v).toLowerCase());

// Número do .env: ausente, vazio ou inválido => padrão. 0 é valor válido — várias opções
// usam "0 desliga" — e o antigo `Number(x) || padrão` trocava o 0 pelo padrão em silêncio.
export const num = (v, def) => {
  if (v === undefined || String(v).trim() === '') return def;
  const n = Number(v);
  return Number.isFinite(n) ? n : def;
};

// Para o que só faz sentido positivo (porta, limiar, passo da meta): 0 ou negativo => padrão.
// Um META_STEP negativo, por exemplo, deixava o laço da meta girando para sempre.
export const pos = (v, def) => {
  const n = num(v, def);
  return n > 0 ? n : def;
};

// Inteiro dentro de uma faixa; fora dela (ou não inteiro) => padrão. Contadores, portas e
// passos da meta precisam ser inteiros: um META_STEP de 0,0000001 era "positivo", mas
// somado à meta não mudava nada, e o laço que calcula a próxima meta nunca terminava.
export const inteiro = (v, def, { min = 1, max = 1e9 } = {}) => {
  const n = num(v, def);
  return Number.isSafeInteger(n) && n >= min && n <= max ? n : def;
};

// Opção "0 desliga" com um mínimo quando ligada: 0 ou negativo desliga; um valor ligado
// abaixo do mínimo sobe para ele (um desafio a cada 0,001 minuto viraria metralhadora).
export const desligavel = (v, def, min) => {
  const n = num(v, def);
  if (n <= 0) return 0;
  return Math.max(n, min);
};

export const ROOT_DIR = path.resolve(__dirname, '..');
export const AUDIO_CACHE_DIR = path.join(ROOT_DIR, 'assets', 'audio', 'cache');

/**
 * Pasta dos dados que o Teddy gera sobre a live (memória de espectadores, marcações de
 * cortes, relatórios de ensaio). Fica FORA da pasta do projeto de propósito: assim nunca vai
 * para o git nem para cópias automáticas do projeto (backup em nuvem, por exemplo).
 * Padrão: %LOCALAPPDATA%\TeddyTravolta no Windows; ~/.local/share/teddy-travolta fora dele.
 * TEDDY_DADOS_DIR troca o lugar.
 */
export const DADOS_DIR = process.env.TEDDY_DADOS_DIR
  ? path.resolve(process.env.TEDDY_DADOS_DIR)
  : process.platform === 'win32'
    ? path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local'), 'TeddyTravolta')
    : path.join(os.homedir(), '.local', 'share', 'teddy-travolta');

// Cenas de dança: sem vazias nem repetidas (repetida pesava o sorteio e podia "trocar" para
// a mesma cena); lista vazia volta ao padrão.
const danceScenesLidas = [
  ...new Set(
    (process.env.OBS_SCENE_DANCE || 'danca_loop')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
  ),
];
const danceScenes = danceScenesLidas.length > 0 ? danceScenesLidas : ['danca_loop'];

export const config = {
  tiktokUsername: process.env.TIKTOK_USERNAME || '',
  simulator: bool(process.env.SIMULATOR) || process.argv.includes('--simulator'),
  // Live ainda fechada ao iniciar: espera ela abrir (true) ou encerra o programa (false)
  tiktokWaitForLive: bool(process.env.TIKTOK_WAIT_FOR_LIVE, true),

  obs: {
    host: process.env.OBS_HOST || '127.0.0.1',
    port: inteiro(process.env.OBS_PORT, 4455, { max: 65535 }),
    password: process.env.OBS_PASSWORD || '',
    // Uma ou mais cenas de dança (separadas por vírgula). O sistema alterna
    // entre elas quando está ocioso, dando variedade ao loop.
    danceScenes: danceScenes,
    sceneDance: danceScenes[0], // primária (fallback e checagens)
    sceneCelebration: process.env.OBS_SCENE_CELEBRATION || 'comemoracao',
    // Cena do urso falando calmamente (follows/likes). Vazio = desativada.
    sceneTalk: process.env.OBS_SCENE_TALK || '',
    // Cena do urso indo ao bar (compartilhamentos). Vazio = desativada.
    sceneShare: process.env.OBS_SCENE_SHARE || '',
    // Cena do urso dando boas-vindas (entrada na sala). Vazio = desativada.
    sceneWelcome: process.env.OBS_SCENE_WELCOME || '',
    // Cena do urso fazendo moonwalk (rajada de likes). Vazio = desativada.
    sceneMoonwalk: process.env.OBS_SCENE_MOONWALK || '',
  },

  ttsVoice: process.env.TTS_VOICE || 'pt-BR-AntonioNeural',
  overlayPort: inteiro(process.env.OVERLAY_PORT, 3000, { max: 65535 }),
  // Por segurança o overlay escuta só localmente. Se o OBS rodar em OUTRA máquina
  // da rede, defina OVERLAY_HOST=0.0.0.0 explicitamente (e saiba o que está fazendo).
  overlayHost: process.env.OVERLAY_HOST || '127.0.0.1',
  // Senha opcional do overlay: se definida, o WebSocket só aceita quem abrir
  // http://localhost:3000/?token=<senha>. Recomendado se usar OVERLAY_HOST=0.0.0.0.
  overlayToken: process.env.OVERLAY_TOKEN || '',

  // Mostrar o texto dos comentários no console (true) ou só quem comentou (false).
  // Útil para não expor o chat em captura de tela ou em log salvo em arquivo.
  logChat: bool(process.env.LOG_CHAT, true),

  // Pasta dos dados gerados (ver DADOS_DIR); no config para os testes poderem trocar
  dadosDir: DADOS_DIR,

  // Áudio mudo: o player "toca" esperando a duração, sem som (estúdio de ensaio --mudo)
  audioMudo: false,

  // ===== Funcionalidades extras (todas DESLIGADAS por padrão) =====
  // Painel do operador: página só desta máquina, com senha, para ver e controlar a live.
  painel: {
    enabled: bool(process.env.PAINEL_ENABLED, false),
    port: inteiro(process.env.PAINEL_PORT, 3001, { max: 65535 }),
    token: process.env.PAINEL_TOKEN || '',
  },
  // Memória de espectadores: reconhece quem volta (dados só no computador, em DADOS_DIR).
  memoria: {
    enabled: bool(process.env.MEMORIA_ENABLED, false),
    retencaoDias: inteiro(process.env.MEMORIA_RETENCAO_DIAS, 180, { min: 1, max: 3650 }),
  },
  // Diretor automático: escolhe entre puxar papo, desafio e boas-vindas coletivas pelo
  // ritmo do chat e da audiência, no lugar dos timers fixos de ocioso e desafio.
  diretor: {
    enabled: bool(process.env.DIRETOR_ENABLED, false),
  },
  // Central de cortes: marca os melhores momentos com o tempo da gravação do OBS.
  cortes: {
    enabled: bool(process.env.CORTES_ENABLED, false),
  },

  // Bordão "cantado" por TTS (á á á stayin {nome}!) antes da frase, em presentes grandes
  chant: bool(process.env.CHANT, false),

  // Vinheta cantada (MP3, ex.: gerada no Suno) tocada antes da frase em presentes
  // grandes. Tem prioridade sobre o CHANT. Vazio/inexistente = desativada.
  jingleFile: process.env.JINGLE_FILE ? path.resolve(ROOT_DIR, process.env.JINGLE_FILE) : '',

  thankFollows: bool(process.env.THANK_FOLLOWS, true),
  thankLikes: bool(process.env.THANK_LIKES, false),
  // Likes que UMA pessoa precisa acumular para disparar o moonwalk
  likesThreshold: inteiro(process.env.LIKES_THRESHOLD, 50),
  // Loga CADA like recebido (diagnóstico) — desligue depois de testar
  likesDebug: bool(process.env.LIKES_DEBUG, false),

  // Boas-vindas a quem entra na sala: agradecer só 1 a cada N entradas
  // (lives movimentadas têm MUITAS entradas). 0 desliga as boas-vindas.
  welcomeEvery: inteiro(process.env.WELCOME_EVERY, 10, { min: 0 }),

  // Limiar de coins entre presente pequeno e grande
  bigGiftCoins: 100,

  // Alternar entre as cenas de dança a cada N segundos quando ocioso (0 desliga)
  danceRotateSeconds: desligavel(process.env.DANCE_ROTATE_SECONDS, 25, 5),

  // Descarta boas-vindas (entrada) se já houver esta qtde de itens esperando na fila
  // (evita "fulano entrou" atrasado quando entra muita gente de uma vez). 0 = nunca descarta.
  queueDropWelcomeAfter: inteiro(process.env.QUEUE_DROP_WELCOME_AFTER, 3, { min: 0 }),

  // Falas de engajamento: se ninguém interagir por N segundos, o Teddy puxa papo (0 desliga)
  idlePromptSeconds: desligavel(process.env.IDLE_PROMPT_SECONDS, 40, 10),

  // Comemora ao bater cada múltiplo de N espectadores na sala (0 desliga)
  milestoneEvery: inteiro(process.env.MILESTONE_EVERY, 10, { min: 0 }),

  // ===== Meta da live (barra de progresso no overlay) =====
  meta: {
    // O que a meta conta: "followers" (novos seguidores da live), "coins" (presentes) ou "off"
    type: (process.env.META_TYPE || 'followers').toLowerCase(),
    target: inteiro(process.env.META_TARGET, 5),
    // Quando bate, a próxima meta sobe este tanto (o progresso acumulado continua)
    step: inteiro(process.env.META_STEP, 5),
  },

  // ===== Desafio-relâmpago (o 1º a mandar o gatilho no chat vence) =====
  challenge: {
    everyMin: desligavel(process.env.CHALLENGE_EVERY_MIN, 6, 1), // 0 desliga
    windowSec: inteiro(process.env.CHALLENGE_WINDOW_SEC, 90, { min: 10, max: 3600 }),
  },

  // ===== IA local (Ollama) =====
  llm: {
    enabled: bool(process.env.LLM_ENABLED, false),
    host: process.env.LLM_HOST || 'http://localhost:11434',
    model: process.env.LLM_MODEL || 'qwen2.5:7b-instruct',
    timeoutMs: inteiro(process.env.LLM_TIMEOUT_MS, 8000, { min: 500, max: 120000 }),
    // Contexto do modelo, em tokens. Os pedidos do Teddy cabem folgados em 2048; o padrão do
    // Ollama reservava 64 mil para o qwen3.5 e tomava 2 GB a mais da placa que o OBS usa.
    numCtx: inteiro(process.env.LLM_NUM_CTX, 2048, { min: 1024, max: 131072 }),
    // Usar a IA para gerar as frases de agradecimento (com fallback nas listas fixas)
    phrases: bool(process.env.LLM_PHRASES, true),
    // Teddy responder comentários do chat por voz
    comments: bool(process.env.LLM_COMMENTS, true),
    // Responder só 1 a cada N comentários (chat costuma ser intenso)
    commentEvery: inteiro(process.env.LLM_COMMENT_EVERY, 4),
    // Com público pequeno (espectadores <= este valor) responde TODO comentário (1 a cada 1)
    commentBusyViewers: inteiro(process.env.LLM_COMMENT_BUSY_VIEWERS, 20, { min: 0 }),
    // Mantém o modelo carregado no Ollama por este tempo (evita recarregar/cold start)
    keepAlive: process.env.LLM_KEEP_ALIVE || '30m',
  },
};

// Caracteres de controle (quebra de linha, escape de terminal) vindos do chat ou de apelidos
// bagunçavam o console e podiam forjar linhas falsas de log.
// eslint-disable-next-line no-control-regex -- remover caracteres de controle é o objetivo
const CONTROLE_RE = /[\u0000-\u001F\u007F-\u009F]/g;

export function log(scope, ...args) {
  const ts = new Date().toLocaleTimeString('pt-BR');
  const limpos = args.map((a) => (typeof a === 'string' ? a.replace(CONTROLE_RE, ' ') : a));
  console.log(`[${ts}] [${scope}]`, ...limpos);
}

/** Texto de terceiros pronto para o log: sem controle e cortado (padrão 120 caracteres). */
export function paraLog(texto, max = 120) {
  const t = Array.from(String(texto ?? '').replace(CONTROLE_RE, ' '));
  return t.length > max ? t.slice(0, max).join('') + '…' : t.join('');
}
