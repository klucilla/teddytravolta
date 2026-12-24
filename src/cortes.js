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
const AVISO_SEM_GRAVACAO_MS = 5 * 60 * 1000;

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
      gravacaoInicio: quando - status.duracaoMs, // identifica a gravação (o arquivo do OBS)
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
 * Lê um arquivo de destaques (.jsonl) e devolve os registros válidos.
 * @returns {Promise<Array<{ gravacaoInicio: number, offsetMs: number, tipo: string, rotulo: string }>>}
 */
export async function lerDestaques(arquivo) {
  const texto = await fs.readFile(arquivo, 'utf8');
  const lista = [];
  for (const linha of texto.split(/\r?\n/)) {
    if (!linha.trim()) continue;
    try {
      const r = JSON.parse(linha);
      if (Number.isFinite(r.gravacaoInicio) && Number.isFinite(r.offsetMs) && r.offsetMs >= 0) lista.push(r);
    } catch {
      // linha cortada (encerramento à força): ignora
    }
  }
  return lista;
}

/**
 * Separa os destaques por gravação (o mesmo arquivo do OBS tem o mesmo início, com folga
 * de alguns segundos) e escolhe a gravação que começou mais perto de `inicioArquivoMs`.
 */
export function escolherGravacao(destaques, inicioArquivoMs, toleranciaMs = 10 * 1000) {
  const grupos = [];
  for (const d of [...destaques].sort((a, b) => a.gravacaoInicio - b.gravacaoInicio)) {
    const g = grupos.find((x) => Math.abs(x.inicio - d.gravacaoInicio) <= toleranciaMs);
    if (g) g.itens.push(d);
    else grupos.push({ inicio: d.gravacaoInicio, itens: [d] });
  }
  if (grupos.length === 0) return [];
  if (!Number.isFinite(inicioArquivoMs)) return grupos[grupos.length - 1].itens;
  grupos.sort((a, b) => Math.abs(a.inicio - inicioArquivoMs) - Math.abs(b.inicio - inicioArquivoMs));
  return grupos[0].itens.sort((a, b) => a.offsetMs - b.offsetMs);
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
