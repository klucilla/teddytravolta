// Estúdio de ensaio: toca um roteiro de eventos no Teddy de verdade (fila, voz, overlay e,
// se quiser, OBS), com hora marcada e falhas simuladas — sem precisar do TikTok.
// Os eventos são montados no formato real do protocolo e passam pela mesma normalização da
// live (o simulador comum não faz isso). No fim mostra (e salva) um relatório.
//
//   npm run ensaio -- ensaios/abertura.json            voz real, overlay e OBS de verdade
//   npm run ensaio -- ensaios/rajada.json --mudo       sem som (o ritmo é o mesmo)
//   npm run ensaio -- ensaios/falhas.json --sem-obs    sem mexer no OBS
//   npm run ensaio -- ensaios/desafio.json --seco      sem voz e sem IA: rápido e offline
//   --velocidade 2   acelera o roteiro (o modo --seco também acelera as falas)
//
// Passos do roteiro (campo "tipo"): presente, comentario, likes, follow, share, entrada,
// espectadores, queda, nova_sala, aguardar_conexao, aguardar_anuncio, voz_fora, desafio, ocioso.
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import path from 'node:path';
import * as proto from 'tiktok-live-proto/v3';
import { config, log } from './config.js';
import { buildAnnouncement } from './frases.js';
import { iniciarTeddy } from './teddy.js';
import { disjuntorTts } from './tts.js';

const vazio = (tipo) => proto[tipo].decode(new Uint8Array(0));
const slug = (s) =>
  String(s)
    .toLowerCase()
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .replace(/[^\w]+/g, '-')
    .replace(/^-|-$/g, '');

let proximoMsgId = 1_000_000;
function comum() {
  return { ...vazio('CommonMessageData'), msgId: String(proximoMsgId++) };
}
function usuario(quem, id) {
  return { ...vazio('User'), nickname: quem, id: String(id ?? `ensaio-${slug(quem)}`), displayId: slug(quem) };
}

/**
 * Converte um passo do roteiro na mensagem do protocolo que a biblioteca entregaria.
 * Devolve [nomeDoEventoDaBiblioteca, mensagem] ou null se o passo não for um evento da live.
 */
export function mensagemDoProtocolo(passo) {
  const u = passo.quem ? usuario(passo.quem, passo.id) : undefined;
  switch (passo.tipo) {
    case 'presente': {
      const m = vazio('WebcastGiftMessage');
      m.common = comum();
      m.user = u;
      const repeticoes = passo.repeticoes || 1;
      // type 2 = presente avulso (o "em sequência" exigiria simular cada repetição)
      m.gift = { ...vazio('Gift'), name: passo.presente || 'Rosa', diamondCount: passo.coins ?? 1, type: 2 };
      m.repeatCount = repeticoes;
      m.repeatEnd = 1;
      return ['gift', m];
    }
    case 'comentario': {
      const m = vazio('WebcastChatMessage');
      m.common = comum();
      m.user = u;
      m.content = passo.texto || '';
      return ['chat', m];
    }
    case 'likes': {
      const m = vazio('WebcastLikeMessage');
      m.common = comum();
      m.user = u;
      m.count = passo.quantidade || 1;
      return ['like', m];
    }
    case 'follow':
    case 'share': {
      const m = vazio('WebcastSocialMessage');
      m.common = comum();
      m.user = u;
      return [passo.tipo, m];
    }
    case 'entrada': {
      const m = vazio('WebcastMemberMessage');
      m.common = comum();
      m.user = u;
      return ['member', m];
    }
    case 'espectadores': {
      const m = vazio('WebcastRoomUserSeqMessage');
      m.common = comum();
      m.total = String(passo.total || 0);
      return ['roomUser', m];
    }
    default:
      return null;
  }
}

// Confere as expectativas do roteiro contra o que foi anunciado.
// Chave de um anúncio: "tipo" ou "tipo:nome" (ex.: "meta", "gift:Bia").
function conferir(esperado = {}, anuncios) {
  const chaves = anuncios.map((a) => [a.tipo, `${a.tipo}:${a.nome}`]);
  const indice = (k) => chaves.findIndex((c) => c.includes(k));
  const resultados = [];
  for (const k of esperado.anuncia || []) resultados.push({ ok: indice(k) >= 0, texto: `anuncia "${k}"` });
  for (const k of esperado.nao_anuncia || []) resultados.push({ ok: indice(k) < 0, texto: `não anuncia "${k}"` });
  if (esperado.minimo_anuncios !== undefined) {
    resultados.push({
      ok: anuncios.length >= esperado.minimo_anuncios,
      texto: `pelo menos ${esperado.minimo_anuncios} anúncios (houve ${anuncios.length})`,
    });
  }
  for (const [a, b] of esperado.antes || []) {
    const ia = indice(a);
    const ib = indice(b);
    resultados.push({ ok: ia >= 0 && (ib < 0 || ia < ib), texto: `"${a}" antes de "${b}"` });
  }
  return resultados;
}

/**
 * Executa um roteiro. Devolve o relatório: { nome, anuncios, eventos, descartes, verificacoes, ok, texto }.
 * @param {any} roteiro
 * @param {{ mudo?: boolean, semObs?: boolean, seco?: boolean, velocidade?: number, salvar?: boolean }} [opcoes]
 */
export async function executarEnsaio(roteiro, { mudo = false, semObs = false, seco = false, velocidade = 1, salvar = true } = {}) {
  const v = velocidade > 0 ? velocidade : 1;
  const passos = [...(roteiro.eventos || [])].sort((a, b) => (a.t || 0) - (b.t || 0));
  let sala = roteiro.sala || 'ensaio';

  // Ensaio é sempre "live real" com usuário fictício: o roteiro substitui a biblioteca.
  // Os timers fixos de ocioso e desafio ficam de fora: quem dita o ritmo é o roteiro.
  const antes = {
    simulator: config.simulator,
    tiktokUsername: config.tiktokUsername,
    audioMudo: config.audioMudo,
    idlePromptSeconds: config.idlePromptSeconds,
    challenge: config.challenge,
  };
  Object.assign(config, {
    simulator: false,
    tiktokUsername: config.tiktokUsername || 'ensaio',
    audioMudo: mudo || seco,
    idlePromptSeconds: 0,
    challenge: { ...config.challenge, everyMin: 0 },
  });

  let conexao = null;
  let conectada = false; // durante uma queda, os eventos não chegam (como na live real)
  let perdidos = 0;
  const criarConexao = () => {
    conexao = new EventEmitter();
    conexao.connect = async () => {
      conectada = true;
      return { roomId: sala };
    };
    conexao.disconnect = async () => {};
    return conexao;
  };

  // --seco: monta o anúncio só com as frases fixas (sem IA nem voz) e "fala" pelo tempo do card
  const opcoesFila = seco
    ? {
        _preparar: async (ev) => {
          const a = buildAnnouncement(ev);
          if (!a) return null;
          if (a.type === 'comment') a.phrase = `(resposta da IA ao comentário de ${a.nome})`;
          return { announcement: a, audioFiles: [], duracoes: [] };
        },
        _tocar: (a, _arquivos, _duracoes, signal) =>
          new Promise((r) => {
            const t = setTimeout(r, (Math.min(a.overlaySeconds || 3, 6) * 1000) / v);
            signal?.addEventListener('abort', () => (clearTimeout(t), r(undefined)), { once: true }); // interrompido no painel
          }),
      }
    : undefined;

  let inicio = Date.now();
  const relogio = () => ((Date.now() - inicio) / 1000) * v; // segundos do roteiro
  const anuncios = [];
  const eventos = {};
  const descartes = [];

  log('ensaio', `▶ roteiro "${roteiro.nome || 'sem nome'}" (${passos.length} passos${v !== 1 ? `, ${v}x` : ''}${seco ? ', seco' : mudo ? ', mudo' : ''})`);
  const teddy = await iniciarTeddy({ criarConexao, semObs: semObs || seco, aquecer: !seco, opcoesFila, modoEnsaio: true }).catch((e) => {
    Object.assign(config, antes); // não subiu (porta do overlay ocupada, por exemplo)
    throw e;
  });
  inicio = Date.now(); // o roteiro conta a partir do Teddy pronto, não do tempo que ele levou para iniciar
  teddy.orq.eventos.on('anuncio', (a) =>
    anuncios.push({ t: relogio(), tipo: a.type, nome: a.nome || a.trigger || '', frase: a.phrase })
  );
  teddy.orq.eventos.on('evento', (e) => (eventos[e.tipo] = (eventos[e.tipo] || 0) + 1));
  teddy.orq.eventos.on('descarte', (d) => descartes.push({ t: relogio(), tipo: d.tipo, quem: d.dados?.user || '' }));

  const espera = (ms) => new Promise((r) => setTimeout(r, ms));
  try {
    for (const passo of passos) {
      const falta = ((passo.t || 0) - relogio()) * (1000 / v);
      if (falta > 0) await espera(falta);
      const msg = mensagemDoProtocolo(passo);
      if (msg) {
        if (conectada) conexao?.emit(msg[0], msg[1]);
        else perdidos++;
        continue;
      }
      switch (passo.tipo) {
        case 'queda':
          log('ensaio', '⚡ a live caiu (reconecta sozinha na mesma sala)');
          conectada = false;
          conexao?.emit('disconnected');
          break;
        case 'nova_sala':
          sala = passo.sala || `${sala}-nova`;
          log('ensaio', `⚡ nova live (sala ${sala})`);
          conectada = false;
          conexao?.emit('disconnected');
          break;
        case 'voz_fora':
          disjuntorTts.forcarPausa((passo.segundos || 60) * 1000);
          break;
        case 'desafio':
          if (!teddy.orq.tickDesafio(passo.gatilho ? () => ({ trigger: passo.gatilho, anuncio: `Desafio! Manda só ${passo.gatilho} no chat!` }) : undefined)) {
            log('ensaio', '✖ desafio não lançado: precisa da live no ar, da fila vazia e de nenhum outro valendo');
          }
          break;
        case 'ocioso':
          // Direto na fila: o tickOcioso só falaria depois de IDLE_PROMPT_SECONDS de silêncio
          teddy.orq.enfileirar({ type: 'idle' });
          break;
        case 'aguardar_conexao': {
          // A reconexão real leva ~10s (não acelera com o roteiro): segura até a live voltar
          const ate = Date.now() + 60000;
          while (!conectada && Date.now() < ate) await espera(200);
          log('ensaio', conectada ? '✔ live reconectada' : '✖ a live não reconectou em 60s');
          break;
        }
        case 'aguardar_anuncio': {
          // Segura até o Teddy anunciar: a janela do desafio só abre nessa hora, e a voz pode demorar
          const ate = Date.now() + 60000;
          const saiu = () => anuncios.some((a) => a.tipo === passo.de);
          while (!saiu() && Date.now() < ate) await espera(50 / v);
          if (!saiu()) log('ensaio', `✖ o anúncio "${passo.de}" não saiu em 60s`);
          break;
        }
        default:
          log('ensaio', `passo desconhecido ignorado: ${passo.tipo}`);
      }
    }
    // Espera a fila esvaziar (ou o limite do roteiro)
    // Acelerado, o limite do roteiro vira milissegundos: 5 s é o mínimo para uma máquina lenta
    const limite = Date.now() + Math.max(((roteiro.fim_apos ?? 60) * 1000) / v, 5000);
    let calmo = 0;
    while (Date.now() < limite && calmo < 3) {
      await espera(500 / v);
      calmo = teddy.orq.queue.size === 0 && !teddy.orq.queue.busy ? calmo + 1 : 0;
    }
  } finally {
    await teddy.parar();
    Object.assign(config, antes);
  }

  const verificacoes = conferir(roteiro.esperado, anuncios);
  const ok = verificacoes.every((r) => r.ok);
  const linhas = [
    `ENSAIO: ${roteiro.nome || 'sem nome'}${roteiro.descricao ? ` — ${roteiro.descricao}` : ''}`,
    `modo: ${seco ? 'seco (sem voz nem IA)' : mudo ? 'mudo' : 'voz real'}${semObs || seco ? ', sem OBS' : ''}, velocidade ${v}x`,
    '',
    `eventos recebidos: ${Object.entries(eventos).map(([k, n]) => `${k} ${n}`).join(', ') || 'nenhum'}`,
    `anúncios: ${anuncios.length} | descartados pela fila: ${descartes.length} | perdidos com a live caída: ${perdidos}`,
    '',
    'LINHA DO TEMPO',
    ...anuncios.map((a) => `  ${a.t.toFixed(1).padStart(6)}s  ${a.tipo.padEnd(14)} ${a.nome}  —  ${a.frase || ''}`),
    ...(descartes.length ? ['', 'DESCARTADOS', ...descartes.map((d) => `  ${d.t.toFixed(1).padStart(6)}s  ${d.tipo} ${d.quem}`)] : []),
    ...(verificacoes.length ? ['', 'VERIFICAÇÕES', ...verificacoes.map((r) => `  ${r.ok ? '✔' : '✖'} ${r.texto}`)] : []),
    '',
    ok ? 'RESULTADO: ok' : 'RESULTADO: falhou',
  ];
  const texto = linhas.join('\n');

  if (salvar) {
    const pasta = path.join(config.dadosDir, 'ensaios');
    fs.mkdirSync(pasta, { recursive: true });
    const quando = new Date().toISOString().replace(/[:T]/g, '-').slice(0, 19);
    const arquivo = path.join(pasta, `${slug(roteiro.nome || 'ensaio')}-${quando}.txt`);
    fs.writeFileSync(arquivo, texto + '\n');
    log('ensaio', `relatório salvo em ${arquivo}`);
  }
  return { nome: roteiro.nome, anuncios, eventos, descartes, perdidos, verificacoes, ok, texto };
}

/** Lê a linha de comando. O número de --velocidade não pode ser confundido com o roteiro. */
export function lerArgumentos(args) {
  const iv = args.indexOf('--velocidade');
  return {
    arquivo: args.find((a, i) => !a.startsWith('--') && (iv < 0 || i !== iv + 1)),
    opcoes: {
      mudo: args.includes('--mudo'),
      semObs: args.includes('--sem-obs'),
      seco: args.includes('--seco'),
      velocidade: iv >= 0 ? Number(args[iv + 1]) || 1 : 1,
    },
  };
}

// Execução direta: npm run ensaio -- <roteiro.json> [--mudo] [--sem-obs] [--seco] [--velocidade N]
if (process.argv[1] && /ensaio\.js$/.test(process.argv[1].replace(/\\/g, '/'))) {
  const { arquivo, opcoes } = lerArgumentos(process.argv.slice(2));
  if (!arquivo) {
    const pasta = path.resolve('ensaios');
    const lista = fs.existsSync(pasta) ? fs.readdirSync(pasta).filter((f) => f.endsWith('.json')) : [];
    console.log('Uso: npm run ensaio -- ensaios/<roteiro>.json [--mudo] [--sem-obs] [--seco] [--velocidade 2]');
    if (lista.length) console.log(`Roteiros disponíveis: ${lista.join(', ')}`);
    process.exit(2);
  }
  const roteiro = JSON.parse(fs.readFileSync(path.resolve(arquivo), 'utf8'));
  const relatorio = await executarEnsaio(roteiro, opcoes);
  console.log('\n' + relatorio.texto);
  process.exit(relatorio.ok ? 0 : 1);
}
