// Central de cortes (CORTES_ENABLED): durante a live, anota o instante de cada momento bom
// (presentão, vencedor do desafio, meta, marco de audiência, chuva de likes) no tempo da
// gravação do OBS. Depois da live, `npm run cortes -- <gravação.mp4>` recorta os clipes
// verticais prontos para postar (a postagem é sempre manual: automação de postagem viola os
// termos do TikTok e arrisca a conta).
//
// O Teddy NUNCA inicia nem para a gravação: só pergunta ao OBS se está gravando e há quanto
// tempo (GetRecordStatus). Se a gravação for Hybrid MP4 (OBS 30.2+), também marca um
// capítulo no arquivo (CreateRecordChapter). Os destaques não guardam nomes de ninguém.
import fs from 'node:fs/promises';
import path from 'node:path';
import { config, log as logPadrao } from './config.js';

const MESMO_TIPO_MS = 20 * 1000; // dois destaques iguais em 20 s viram um só
const MINUTO_MS = 60 * 1000;
const AVISO_SEM_GRAVACAO_MS = 5 * MINUTO_MS;

/** Rótulo do destaque para este anúncio (sem nomes), ou null se não é destaque. */
export function rotuloDoDestaque(a) {
  if (!a || a.privado) return null;
  switch (a.type) {
    case 'gift':
      return a.big ? `Presentão: ${a.giftName || 'presente'}${a.coins ? ` (${a.coins} coins)` : ''}` : null;
    case 'challenge_win':
      return 'Vencedor do desafio-relâmpago';
    case 'meta':
      return 'Meta da live batida';
    case 'milestone':
      return `${a.count} na pista`;
    case 'likes':
      return 'Chuva de likes (moonwalk)';
    default:
      return null;
  }
}

const dataLocal = (ms) => {
  const d = new Date(ms);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

/** Pasta dos arquivos de destaques (DADOS_DIR/cortes). */
export const pastaDeDestaques = (dadosDir = config.dadosDir) => path.join(dadosDir, 'cortes');

/**
 * Liga a marcação de destaques.
 * @param {{ orq: any, obs: any, dir?: string, agora?: () => number, log?: Function }} pecas
 */
export function criarCortes({ orq, obs, dir = pastaDeDestaques(), agora = () => Date.now(), log = logPadrao }) {
  const ultimoPorTipo = new Map();
  const contagem = { marcados: 0, perdidos: 0, capitulos: 0 };
  let ultimoAviso = 0;
  let ultimo = null;
  let fila = Promise.resolve(); // gravações em ordem, uma por vez

  async function marcar(a, rotulo) {
    const status = await obs.statusGravacao?.();
    if (!status?.ativa || status.pausada) {
      contagem.perdidos++;
      if (agora() - ultimoAviso > AVISO_SEM_GRAVACAO_MS) {
        ultimoAviso = agora();
        const motivo = !status
          ? 'o OBS não está conectado'
          : status.pausada
            ? 'a gravação do OBS está pausada'
            : 'o OBS não está gravando. O Teddy nunca inicia a gravação — ligue em Iniciar gravação no OBS';
        log('cortes', `destaque não marcado ("${rotulo}"): ${motivo}`);
      }
      return;
    }
    const quando = agora();
    const registro = {
      quando: new Date(quando).toISOString(),
      gravacao: status.gravacao ?? undefined, // identifica a gravação (o arquivo do OBS)
      // Só pela conta do relógio, cada pausa da gravação empurrava o início para a frente
      gravacaoInicio: status.inicioMs ?? quando - status.duracaoMs,
      offsetMs: status.duracaoMs,
      tipo: a.type,
      rotulo,
    };
    await fs.mkdir(dir, { recursive: true });
    await fs.appendFile(path.join(dir, `destaques-${dataLocal(quando)}.jsonl`), JSON.stringify(registro) + '\n');
    contagem.marcados++;
    ultimo = { rotulo, offsetMs: status.duracaoMs };
    if (await obs.marcarCapitulo?.(rotulo)) contagem.capitulos++;
    const seg = Math.round(status.duracaoMs / 1000);
    log('cortes', `🎬 destaque marcado em ${Math.floor(seg / 60)}min${String(seg % 60).padStart(2, '0')}s da gravação: ${rotulo}`);
  }

  const aoAnunciar = (a) => {
    const rotulo = rotuloDoDestaque(a);
    if (!rotulo) return;
    const t = agora();
    if (t - (ultimoPorTipo.get(a.type) ?? -Infinity) < MESMO_TIPO_MS) return;
    ultimoPorTipo.set(a.type, t);
    fila = fila
      .then(() => marcar(a, rotulo))
      .catch((e) => log('cortes', `erro ao marcar destaque: ${e.message}`));
  };
  orq.eventos.on('anuncio', aoAnunciar);

  return {
    /** Espera as marcações em andamento (testes e encerramento). */
    pendentes: () => fila,
    estado: () => ({ ...contagem, ultimo }),
    async parar() {
      orq.eventos.off('anuncio', aoAnunciar);
      await fila;
    },
  };
}

// ---------- recorte (usado pelo npm run cortes) ----------

/**
 * @typedef {{ quando?: string, gravacao?: string, gravacaoInicio: number, offsetMs: number, tipo: string, rotulo: string }} Destaque
 *   gravacao não existe nos arquivos mais antigos.
 * @typedef {{ inicio: number, itens: Destaque[] }} Gravacao
 */

/**
 * Lê um arquivo de destaques (.jsonl) e devolve os registros válidos.
 * @param {string} arquivo
 * @param {() => void} [aoIgnorar] chamado a cada linha estragada
 * @returns {Promise<Destaque[]>}
 */
export async function lerDestaques(arquivo, aoIgnorar = () => {}) {
  const texto = await fs.readFile(arquivo, 'utf8');
  const lista = [];
  for (const linha of texto.split(/\r?\n/)) {
    if (!linha.trim()) continue;
    try {
      const r = JSON.parse(linha);
      if (Number.isFinite(r.gravacaoInicio) && Number.isFinite(r.offsetMs) && r.offsetMs >= 0) lista.push(r);
      else aoIgnorar();
    } catch {
      aoIgnorar(); // linha cortada (encerramento à força)
    }
  }
  return lista;
}

const INICIO_FOLGA_MS = 10 * 1000;
const OUTRO_DIA_MS = 12 * 60 * MINUTO_MS;
const quandoMs = (d) => Date.parse(d.quando) || d.gravacaoInicio + d.offsetMs;

// `d` foi marcado depois de `anterior`: é a mesma gravação? null = não dá para provar.
// Vale porque o OBS grava uma coisa de cada vez e o tempo gravado nunca anda mais rápido que
// o relógio (na pausa, ele para).
function mesmaGravacao(anterior, d) {
  if (d.gravacao && d.gravacao === anterior.gravacao) return true;
  if (d.offsetMs < anterior.offsetMs) return false; // o tempo gravado recomeçou
  // Tem mais tempo gravado do que passou desde o anterior: já estava gravando naquela hora
  if (quandoMs(d) - d.offsetMs <= quandoMs(anterior)) return true;
  // O começo da gravação de `d` foi visto (não deduzido) e o identificador é outro
  if (anterior.gravacao && d.gravacao?.startsWith('inicio-')) return false;
  return Math.abs(d.gravacaoInicio - anterior.gravacaoInicio) <= INICIO_FOLGA_MS ? true : null;
}

/**
 * Separa os destaques por gravação, da mais antiga para a mais nova. Na dúvida, separa: um
 * destaque na gravação errada vira um corte no momento errado, pior do que um corte a menos.
 * @param {Destaque[]} destaques
 * @param {{ arquivoIndicado?: boolean }} [opcoes]
 *   arquivoIndicado: o operador apontou o arquivo de destaques deste vídeo (--destaques);
 *   então só separa o que com certeza é de outra gravação.
 * @returns {Gravacao[]}
 */
export function separarGravacoes(destaques, { arquivoIndicado = false } = {}) {
  /** @type {Gravacao[]} */
  const grupos = [];
  for (const d of [...destaques].sort((a, b) => quandoMs(a) - quandoMs(b))) {
    const g = grupos[grupos.length - 1];
    if (g && (mesmaGravacao(g.itens[g.itens.length - 1], d) ?? arquivoIndicado)) {
      g.itens.push(d);
      g.inicio = Math.min(g.inicio, d.gravacaoInicio); // a pausa só empurra para a frente
    } else {
      grupos.push({ inicio: d.gravacaoInicio, itens: [d] });
    }
  }
  return grupos;
}

/**
 * Os destaques da gravação que começou mais perto de `inicioMs` (opções: separarGravacoes).
 * A mais próxima só serve se for da mesma noite: um vídeo sem nenhum destaque era cortado nos
 * momentos de uma live de outro dia.
 * @returns {Destaque[]}
 */
export function escolherGravacao(destaques, inicioMs, { arquivoIndicado = false } = {}) {
  const distancia = (g) => Math.abs(g.inicio - inicioMs);
  const [escolhida] = separarGravacoes(destaques, { arquivoIndicado }).sort((x, y) => distancia(x) - distancia(y));
  if (!escolhida || (!arquivoIndicado && distancia(escolhida) > OUTRO_DIA_MS)) return [];
  return escolhida.itens;
}

/**
 * Quando este vídeo começou a ser gravado. A criação do arquivo só serve no original do OBS:
 * num MP4 convertido ao parar de gravar (ou numa cópia), ela é posterior — aí vale a última
 * modificação menos a duração.
 * @param {{ birthtimeMs: number, mtimeMs: number }} stat
 * @param {number | null | undefined} duracaoMs
 */
export function inicioDoVideo({ birthtimeMs, mtimeMs }, duracaoMs) {
  return Math.min(birthtimeMs || mtimeMs, mtimeMs - (duracaoMs || 0));
}

/**
 * Os destaques deste vídeo, já no tempo dele, e os que ficaram de fora.
 *
 * No arquivo original do OBS, a criação é o começo exato, e isso decide: só vale o que foi
 * marcado enquanto ele era gravado. Sem essa conferência, um vídeo sem nenhum destaque era
 * cortado nos momentos da gravação anterior da mesma noite, e cada arquivo de uma gravação
 * dividida pelo OBS era cortado nos momentos do primeiro. Numa cópia ou num MP4 convertido o
 * começo é só aproximado (uma pausa o desloca), e fica a escolha pela gravação mais próxima.
 * @param {Destaque[]} destaques
 * @param {{ birthtimeMs: number, mtimeMs: number }} stat
 * @param {number | null | undefined} duracaoMs
 * @param {{ arquivoIndicado?: boolean }} [opcoes]
 * @returns {{ destaques: Destaque[], outras: Gravacao[], foraDoTrecho: number }}
 */
export function destaquesDoVideo(destaques, stat, duracaoMs, { arquivoIndicado = false } = {}) {
  const inicioMs = inicioDoVideo(stat, duracaoMs);
  const grupos = separarGravacoes(destaques, { arquivoIndicado });
  const original = duracaoMs > 0 && stat.birthtimeMs > 0 && stat.birthtimeMs <= stat.mtimeMs - duracaoMs + INICIO_FOLGA_MS;
  if (arquivoIndicado || !original) {
    const itens = escolherGravacao(destaques, inicioMs, { arquivoIndicado });
    return { destaques: itens, outras: grupos.filter((g) => !g.itens.includes(itens[0])), foraDoTrecho: 0 };
  }
  const noTrecho = (d) => quandoMs(d) >= inicioMs - INICIO_FOLGA_MS && quandoMs(d) <= stat.mtimeMs + INICIO_FOLGA_MS;
  const gravacao = grupos.find((g) => g.itens.some(noTrecho));
  if (!gravacao) return { destaques: [], outras: grupos, foraDoTrecho: 0 };
  const itens = gravacao.itens.filter(noTrecho);
  // Começou bem depois da gravação: é a continuação de uma gravação dividida, e o tempo do OBS
  // (contado desde o primeiro arquivo) não serve aqui. Uma pausa dentro dela não é descontada.
  const continuacao = inicioMs - gravacao.inicio > INICIO_FOLGA_MS;
  return {
    destaques: continuacao ? itens.map((d) => ({ ...d, offsetMs: Math.max(0, quandoMs(d) - inicioMs) })) : itens,
    outras: grupos.filter((g) => g !== gravacao),
    foraDoTrecho: gravacao.itens.length - itens.length,
  };
}

const dataHora = (ms) => new Date(ms).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' });

/**
 * Explica, em linhas para o console, os destaques que não viraram corte ([] se todos viraram).
 * @param {{ outras: Gravacao[], foraDoTrecho: number, estragadas: number }} fora
 */
export function explicarDeFora({ outras, foraDoTrecho, estragadas }) {
  const deOutras = outras.reduce((n, g) => n + g.itens.length, 0);
  const total = deOutras + foraDoTrecho + estragadas;
  if (total === 0) return [];
  const linhas = [`${total} destaque(s) de fora:`];
  if (deOutras > 0) {
    const datas = outras.slice(-3).map((g) => `${dataHora(g.inicio)}: ${g.itens.length}`).join('; ');
    linhas.push(`  ${deOutras} de outra${outras.length > 1 ? `s ${outras.length} gravações` : ' gravação'} (${outras.length > 3 ? 'as últimas: ' : ''}${datas})`);
  }
  if (foraDoTrecho > 0) linhas.push(`  ${foraDoTrecho} fora do trecho deste vídeo (o OBS dividiu a gravação em mais de um arquivo? Corte os outros também)`);
  if (estragadas > 0) linhas.push(`  ${estragadas} com a linha estragada no arquivo de destaques`);
  return linhas;
}

/**
 * Janelas de corte ao redor dos destaques: `antesMs` antes e `depoisMs` depois de cada um,
 * dentro do vídeo; janelas que se encostam viram uma só (com os rótulos juntos).
 */
export function janelasDeCorte(destaques, { antesMs = 15000, depoisMs = 12000, duracaoMs = Infinity } = {}) {
  const janelas = [];
  for (const d of [...destaques].sort((a, b) => a.offsetMs - b.offsetMs)) {
    if (d.offsetMs > duracaoMs) continue; // destaque depois do fim do arquivo (outra gravação)
    const inicio = Math.max(0, d.offsetMs - antesMs);
    const fim = Math.min(duracaoMs, d.offsetMs + depoisMs);
    const anterior = janelas[janelas.length - 1];
    if (anterior && inicio <= anterior.fimMs) {
      anterior.fimMs = Math.max(anterior.fimMs, fim);
      anterior.rotulos.push(d.rotulo);
      anterior.tipos.push(d.tipo);
    } else {
      janelas.push({ inicioMs: inicio, fimMs: fim, rotulos: [d.rotulo], tipos: [d.tipo] });
    }
  }
  return janelas;
}

const HASHTAGS = '#teddytravolta #live #discoteca #anos70 #disco #dança';
const TITULOS = {
  gift: 'O Teddy ganhou um presentão na live! 🕺🎁',
  challenge_win: 'Desafio-relâmpago: quem foi mais rápido? ⚡',
  meta: 'Batemos a meta da live! 🎉',
  milestone: 'A pista lotou! 🪩',
  likes: 'Chuva de likes = moonwalk do Teddy! 💛',
};

/** Sugestão de título + hashtags para o corte (o operador revisa antes de postar). */
export function legendaDoCorte(tipos) {
  const tipo = ['gift', 'challenge_win', 'meta', 'milestone', 'likes'].find((t) => tipos.includes(t)) || 'milestone';
  return `${TITULOS[tipo]} ${HASHTAGS}`;
}

/** Nome de arquivo seguro para o corte. */
export function nomeDoCorte(n, rotulo) {
  const slug = String(rotulo)
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 40);
  return `${String(n).padStart(2, '0')}-${slug || 'destaque'}.mp4`;
}
