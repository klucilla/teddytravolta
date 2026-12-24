// Edge TTS (gratuito, sem API key) com cache de áudios em disco.
// Gera MP3 em assets/audio/cache/<hash-da-frase>.mp3 e reusa se já existir.
import { spawn } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { MsEdgeTTS, OUTPUT_FORMAT } from 'msedge-tts';
import { AUDIO_CACHE_DIR, config, log } from './config.js';
import { apelidoBloqueado } from './moderation.js';

// Emoji "de verdade": pictogramas, bandeiras, tons de pele e os conectores de sequência
// (ZWJ, seletor de variação, keycap). Não usar \p{Emoji_Component}: ele inclui os dígitos
// 0-9, # e * (por causa dos keycaps) e apagava "DiscoFan42" -> "DiscoFan".
// Os conectores (ZWJ, seletores de variação, keycap) ficam fora da classe: dentro dela eles se
// "grudam" no caractere vizinho e a regex fica enganosa de ler.
const EMOJI_RE = /[\p{Extended_Pictographic}\p{Regional_Indicator}\u{1F3FB}-\u{1F3FF}]|\u200D|\uFE0E|\uFE0F|\u20E3/gu;
const URL_RE = /https?:\/\/\S+|www\.\S+/gi;

// Edge TTS é serviço de rede e o msedge-tts não tem timeout próprio: uma conexão pendurada
// deixava a fila esperando para sempre, e o Teddy emudecia até o fim da live.
const TTS_TIMEOUT_MS = 15000;

// Disjuntor: com o Edge TTS fora do ar, cada fala esperava até 15s antes de desistir —
// 20 eventos sem cache eram 5 minutos de fila parada. Depois de 2 falhas seguidas, a rede
// fica em pausa por 60s (o cache continua funcionando normalmente nesse tempo).
const FALHAS_PARA_PAUSAR = 2;
const PAUSA_TTS_MS = 60000;
// Serviço lento, que derruba o pedido em vez de segurar a fila: pausa curta. Com 60s, uma hora
// de lentidão deixava quase todo agradecimento com a fala de reserva, sem o nome.
const PAUSA_TTS_CURTA_MS = 20000;
let falhasSeguidasTts = 0;
let ttsPausadoAte = 0;

/** true enquanto o disjuntor do Edge TTS estiver aberto (sem tentar a rede). */
export function ttsEmPausa() {
  return Date.now() < ttsPausadoAte;
}

/** O disjuntor em si (separado da rede para poder ser testado). */
export const disjuntorTts = {
  /** Lança erro se a voz pela rede estiver em pausa. */
  verificar() {
    if (ttsEmPausa()) {
      throw new Error(`Edge TTS em pausa por ${Math.ceil((ttsPausadoAte - Date.now()) / 1000)}s após falhas seguidas`);
    }
  },
  sucesso() {
    falhasSeguidasTts = 0;
  },
  /** @param {{ semResposta?: boolean }} [erro] semResposta: segurou a fila até o prazo */
  falha(erro = { semResposta: true }) {
    if (++falhasSeguidasTts >= FALHAS_PARA_PAUSAR) {
      const pausaMs = erro.semResposta ? PAUSA_TTS_MS : PAUSA_TTS_CURTA_MS;
      ttsPausadoAte = Date.now() + pausaMs;
      log('tts', `Edge TTS falhou ${falhasSeguidasTts} vezes seguidas: voz pela rede em pausa por ${pausaMs / 1000}s (o cache continua valendo)`);
    }
  },
  /** Força a pausa (estúdio de ensaio: simula o Edge TTS fora do ar). */
  forcarPausa(ms) {
    ttsPausadoAte = Date.now() + ms;
    log('tts', `voz pela rede em pausa forçada por ${Math.round(ms / 1000)}s (ensaio)`);
  },
  /** Só para testes: volta ao estado inicial. */
  reiniciar() {
    falhasSeguidasTts = 0;
    ttsPausadoAte = 0;
  },
};

// Falas genéricas (sem nome) geradas quando a voz está funcionando e guardadas no cache.
// Se o Edge TTS cair no meio da live, o anúncio usa uma delas em vez de sair mudo.
export const FRASES_RESERVA = {
  gift: ['Valeu pelo presente, você é demais!', 'Obrigado pelo presente, a pista agradece!'],
  follow: ['Valeu por seguir o canal!'],
  share: ['Valeu por compartilhar a live! Esse brinde é seu!'],
  likes: ['Chuva de likes! Bora de moonwalk!'],
  join: ['Bem-vindo à pista!'],
  meta: ['Batemos a meta! Valeu, pista!'],
  milestone: ['A pista tá cheia! Valeu, galera!'],
  challenge_win: ['Temos um campeão! Parabéns!'],
  idle: ['Comenta aí, a pista tá esperando!'],
  retorno: ['Olha quem voltou pra pista! Que bom te ver de novo!'],
  coletiva: ['Sejam bem-vindos à pista!'],
  memoria: ['Combinado!'],
};

/**
 * Deixa o apelido pronto para a voz e o overlay: sem emoji, link e símbolo; mantém letras
 * (com acento) e números. Vazio, só números ou barrado pela moderação vira "amigo".
 */
export function sanitizeName(raw) {
  if (!raw) return 'amigo';
  // Modera o apelido ORIGINAL antes de limpar: a limpeza tira pontuação e símbolos, e o
  // filtro usa justamente eles para pegar disfarces como "p.o.r.r.a" e links.
  if (apelidoBloqueado(String(raw))) return 'amigo';
  const clean = String(raw)
    .normalize('NFKC') // letras "estilizadas" (𝓛𝓾𝓷𝓪) viram letras comuns, que o TTS lê
    // Invisível some em vez de virar espaço: "Lu<zero width>na" era lido "Lu na", e o "nome em
    // branco" (U+3164, que o Unicode conta como letra) passava e a frase saía sem nome.
    .replace(/\p{Default_Ignorable_Code_Point}/gu, '')
    .replace(URL_RE, ' ')
    .replace(EMOJI_RE, ' ')
    .replace(/[^\p{L}\p{N} ]/gu, ' ')
    .replace(/\d{5,}/g, ' ') // "user8472910384": o TTS leria "oito bilhões..."
    .replace(/\s+/g, ' ')
    .trim();
  // Corta por caractere, não por unidade UTF-16 (slice podia partir uma letra ao meio)
  const curto = Array.from(clean).slice(0, 40).join('').trim();
  if (!curto || /^user$/i.test(curto) || apelidoBloqueado(curto)) return 'amigo';
  return curto;
}

// O texto é inserido em SSML pelo msedge-tts; escapar entidades XML.
function escapeXml(text) {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

export function cacheFileFor(text) {
  const hash = createHash('sha1').update(`${config.ttsVoice}|${text}`).digest('hex');
  return path.join(AUDIO_CACHE_DIR, `${hash}.mp3`);
}

// O arquivo está no cache? O HIT renova a data dele: a limpeza apaga por data, então sem
// isso as frases fixas mais usadas eram apagadas e geradas de novo a cada 14 dias.
async function cacheHit(file) {
  try {
    const stat = await fs.stat(file);
    if (stat.size === 0) return false;
    const agora = new Date();
    await fs.utimes(file, agora, agora).catch(() => {});
    return true;
  } catch {
    return false; // não existe, gerar
  }
}

// Sínteses em andamento por arquivo de cache. Com a fila preparando a próxima fala enquanto
// a atual toca, duas preparações podem pedir a MESMA frase ao mesmo tempo; sem isto elas
// escreviam no mesmo .tmp e a segunda renomeação falhava. A segunda agora espera a primeira.
const emAndamento = new Map();

function umaPorVez(chave, gerar) {
  const atual = emAndamento.get(chave);
  if (atual) return atual;
  const promessa = gerar().finally(() => emAndamento.delete(chave));
  emAndamento.set(chave, promessa);
  return promessa;
}

/**
 * Gera (ou reusa do cache) o áudio MP3 da frase. Retorna o caminho do arquivo.
 */
export function synthesize(text) {
  return umaPorVez(cacheFileFor(text), () => synthesizeAgora(text));
}

async function synthesizeAgora(text) {
  await fs.mkdir(AUDIO_CACHE_DIR, { recursive: true });
  const file = cacheFileFor(text);

  if (await cacheHit(file)) {
    log('tts', `cache HIT: "${text}"`);
    return file;
  }

  log('tts', `gerando: "${text}" (${config.ttsVoice})`);
  const buffer = await synthBuffer(text);
  const tmp = `${file}.tmp`;
  await fs.writeFile(tmp, buffer);
  await fs.rename(tmp, file);
  return file;
}

// Falas pessoais (memória de espectadores: "olha quem voltou: X, terceira noite") não vão
// para o cache por hash nem para o log: viram um arquivo temporário, apagado depois de
// tocar (e varrido na inicialização, periodicamente e no encerramento).
const vozTemporariaDir = () => path.join(config.dadosDir, 'voz-temporaria');

/** O arquivo é uma fala pessoal temporária? */
export function ehVozTemporaria(file) {
  return path.dirname(path.resolve(file)) === path.resolve(vozTemporariaDir());
}

/** Gera a fala num arquivo temporário (sem cache, sem o texto no log). */
export async function sintetizarTemporario(text) {
  await fs.mkdir(vozTemporariaDir(), { recursive: true });
  log('tts', 'gerando fala pessoal (sem cache; texto fora do log)');
  const buffer = await synthBuffer(text);
  const file = path.join(vozTemporariaDir(), `${randomBytes(12).toString('hex')}.mp3`);
  await fs.writeFile(file, buffer);
  return file;
}

/** Apaga uma fala temporária (sem erro se já não existir). */
export async function apagarVozTemporaria(file) {
  if (ehVozTemporaria(file)) await fs.unlink(file).catch(() => {});
}

/** Varre as falas temporárias com mais de `idadeMs` (0 = todas). */
export async function limparVozTemporaria(idadeMs = 0) {
  const nomes = await fs.readdir(vozTemporariaDir()).catch(() => null);
  if (!nomes) return 0;
  let apagados = 0;
  for (const nome of nomes) {
    const file = path.join(vozTemporariaDir(), nome);
    try {
      if (idadeMs > 0 && Date.now() - (await fs.stat(file)).mtimeMs < idadeMs) continue;
      await fs.unlink(file);
      apagados++;
    } catch {
      // em uso ou já apagado
    }
  }
  return apagados;
}

/**
 * Uma fala de reserva para o tipo de anúncio, se já estiver no cache (não usa a rede).
 * Devolve o caminho do arquivo ou null.
 */
export async function audioDeReserva(tipo) {
  const frases = FRASES_RESERVA[tipo] || [];
  for (const frase of [...frases].sort(() => Math.random() - 0.5)) {
    const file = cacheFileFor(frase);
    if (await cacheHit(file)) return file;
  }
  return null;
}

/**
 * Gera (ou renova no cache) as falas de reserva. Melhor-esforço, em segundo plano, na
 * inicialização: se a voz estiver fora do ar agora, tenta de novo na próxima vez.
 */
export async function prepararReserva() {
  let prontas = 0;
  for (const frase of Object.values(FRASES_RESERVA).flat()) {
    try {
      // Já no cache: só renova a data, sem poluir o log com um "cache HIT" por frase
      if (!(await cacheHit(cacheFileFor(frase)))) await synthesize(frase);
      prontas++;
    } catch {
      break; // voz fora do ar: não insiste agora
    }
  }
  if (prontas > 0) log('tts', `falas de reserva prontas no cache: ${prontas}`);
}

/**
 * Limpa do cache os áudios não usados há mais de N dias (o cache cresceria sem
 * limite com as frases únicas geradas pela IA). Chamada uma vez na inicialização.
 */
export async function cleanupOldCache(maxAgeDays = 14) {
  try {
    const limite = Date.now() - maxAgeDays * 24 * 60 * 60 * 1000;
    // Temporário (.tmp, .tmp.mp3) que sobrou de uma geração interrompida: 1 dia basta
    const limiteTmp = Date.now() - 24 * 60 * 60 * 1000;
    const files = await fs.readdir(AUDIO_CACHE_DIR).catch(() => []);
    let removidos = 0;
    for (const f of files) {
      const temporario = f.endsWith('.tmp') || f.endsWith('.tmp.mp3');
      if (!temporario && !f.endsWith('.mp3')) continue;
      const p = path.join(AUDIO_CACHE_DIR, f);
      const st = await fs.stat(p).catch(() => null);
      if (st && st.mtimeMs < (temporario ? limiteTmp : limite)) {
        // Só conta o que saiu de fato (antes contava até exclusão que falhou)
        if (await fs.unlink(p).then(() => true, () => false)) removidos++;
      }
    }
    if (removidos > 0) log('tts', `cache: ${removidos} áudio(s) antigos removidos`);
  } catch {
    // limpeza é melhor-esforço; nunca impede o sistema de subir
  }
}

async function synthBuffer(text, prosody = {}) {
  disjuntorTts.verificar();
  try {
    const buffer = await synthBufferComRepeticao(text, prosody);
    disjuntorTts.sucesso();
    return buffer;
  } catch (e) {
    disjuntorTts.falha(e);
    throw e;
  }
}

// O serviço derruba o pedido quando a voz demora uns 2,5 s para começar, o que acontece em
// horas de lentidão (medido em 24/12/2026: 4 de cada 5 pedidos com o Antonio). Insistir costuma
// resolver; sem isso, o agradecimento saía com a fala de reserva, sem o nome da pessoa. O
// limite de tempo existe para a fila não esperar demais por uma fala só.
const TENTATIVAS_VOZ = 3;
const LIMITE_PARA_INSISTIR_MS = 7000;

async function synthBufferComRepeticao(text, prosody) {
  const inicio = Date.now();
  for (let tentativa = 1; ; tentativa++) {
    try {
      // As tentativas dividem um prazo só: a última não ganha mais 15s
      return await synthBufferRede(text, prosody, TTS_TIMEOUT_MS - (Date.now() - inicio));
    } catch (e) {
      if (tentativa >= TENTATIVAS_VOZ || Date.now() - inicio > LIMITE_PARA_INSISTIR_MS) throw e;
      log('tts', `o serviço de voz falhou (${e.message.split(' (')[0]}); tentativa ${tentativa + 1} de ${TENTATIVAS_VOZ}`);
    }
  }
}

async function synthBufferRede(text, prosody, prazoMs) {
  const tts = new MsEdgeTTS();
  let timer;
  try {
    const trabalho = (async () => {
      await tts.setMetadata(config.ttsVoice, OUTPUT_FORMAT.AUDIO_24KHZ_48KBITRATE_MONO_MP3);
      const { audioStream } = tts.toStream(escapeXml(text), prosody);
      const chunks = [];
      for await (const chunk of audioStream) chunks.push(chunk);
      return Buffer.concat(chunks);
    })();
    trabalho.catch(() => {}); // se o timeout vencer, o erro tardio não vira rejeição solta
    const limite = new Promise((_, reject) => {
      timer = setTimeout(
        () => reject(Object.assign(new Error(`Edge TTS não respondeu em ${TTS_TIMEOUT_MS / 1000}s`), { semResposta: true })),
        prazoMs
      );
    });
    const buffer = await Promise.race([trabalho, limite]);
    if (buffer.length === 0) throw new Error('Edge TTS retornou áudio vazio');
    return buffer;
  } finally {
    clearTimeout(timer);
    try {
      tts.close(); // cada frase abria um WebSocket que nunca era fechado
    } catch {
      // já fechado
    }
  }
}

// Emenda os MP3s removendo o silêncio que o Edge TTS deixa em volta de cada
// trecho, com uma pausa rítmica de ~0,1s entre eles (senão o "canto" se arrasta).
function concatMp3(files, output) {
  return new Promise((resolve, reject) => {
    const inputs = files.flatMap((f) => ['-i', f]);
    const trim = 'silenceremove=start_periods=1:start_threshold=-40dB,areverse,' +
      'silenceremove=start_periods=1:start_threshold=-40dB,areverse';
    const chains = files
      .map((_, i) => {
        const pad = i < files.length - 1 ? ',apad=pad_dur=0.1' : '';
        return `[${i}:a]${trim}${pad}[a${i}]`;
      })
      .join(';');
    const filter = `${chains};${files.map((_, i) => `[a${i}]`).join('')}concat=n=${files.length}:v=0:a=1[out]`;
    const p = spawn('ffmpeg', ['-y', '-v', 'error', ...inputs, '-filter_complex', filter, '-map', '[out]', '-q:a', '4', output]);
    const watchdog = setTimeout(() => p.kill(), 30000); // 4 trechos curtos: 30s é folga de sobra
    p.on('error', (e) => {
      clearTimeout(watchdog);
      reject(e);
    });
    p.on('exit', (code) => {
      clearTimeout(watchdog);
      if (code === 0) resolve(undefined);
      else reject(new Error(`ffmpeg saiu com código ${code}`));
    });
  });
}

// Notas do "canto" robótico: tons sobem a cada sílaba (melodia genérica,
// de propósito — NÃO é a melodia de Stayin' Alive, que é protegida).
const CHANT_NOTES = [
  { text: 'á!', pitch: '+0Hz' },
  { text: 'á!', pitch: '+45Hz' },
  { text: 'á!', pitch: '+90Hz' },
];

/**
 * Bordão "cantado": "á, á, á, stayin' {nome}!" com tons crescentes.
 * Gera cada nota separada no Edge TTS e emenda com ffmpeg. Cache por nome.
 */
export function synthesizeChant(nome) {
  const hash = createHash('sha1').update(`chant3|${config.ttsVoice}|${nome}`).digest('hex');
  const file = path.join(AUDIO_CACHE_DIR, `${hash}.mp3`);
  return umaPorVez(file, () => synthesizeChantAgora(nome, hash, file));
}

async function synthesizeChantAgora(nome, hash, file) {
  await fs.mkdir(AUDIO_CACHE_DIR, { recursive: true });

  if (await cacheHit(file)) {
    log('tts', `cache HIT (bordão): ${nome}`);
    return file;
  }

  log('tts', `gerando bordão: "á á á stayin ${nome}!"`);
  const parts = [...CHANT_NOTES, { text: `stêinn ${nome}!`, pitch: '+70Hz', rate: 0.85 }];
  const tmpFiles = [];
  try {
    for (let i = 0; i < parts.length; i++) {
      const { text, ...prosody } = parts[i];
      const buf = await synthBuffer(text, prosody);
      const tmp = path.join(AUDIO_CACHE_DIR, `${hash}.part${i}.mp3`);
      await fs.writeFile(tmp, buf);
      tmpFiles.push(tmp);
    }
    // Grava num temporário e só então renomeia: um ffmpeg interrompido deixava um .mp3
    // truncado com o nome final, e ele virava cache "válido" para sempre.
    const tmp = path.join(AUDIO_CACHE_DIR, `${hash}.tmp.mp3`);
    await concatMp3(tmpFiles, tmp);
    await fs.rename(tmp, file);
  } finally {
    await Promise.all(tmpFiles.map((f) => fs.unlink(f).catch(() => {})));
  }
  return file;
}

// Execução direta: node src/tts.js "frase opcional"
if (process.argv[1] && /tts\.js$/.test(process.argv[1].replace(/\\/g, '/'))) {
  const text = process.argv.slice(2).filter((a) => !a.startsWith('--')).join(' ') || 'Valeu, TeddyFan! Você é demais!';
  synthesize(text)
    .then((file) => {
      log('tts', `OK -> ${file}`);
      process.exit(0);
    })
    .catch((e) => {
      console.error('Erro no TTS:', e);
      process.exit(1);
    });
}
