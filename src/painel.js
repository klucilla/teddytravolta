// Painel do operador (PAINEL_ENABLED): página só desta máquina para ver o estado da live e
// agir sem parar o programa — pausar, interromper a fala, silenciar a IA, lançar desafio.
//
// Segurança (desenho revisado com uma segunda opinião antes de implementar):
// - escuta SÓ em 127.0.0.1 (ignora OVERLAY_HOST); Host exato, senão 421 (DNS rebinding);
// - senha obrigatória (PAINEL_TOKEN, ou uma gerada a cada execução) no cabeçalho
//   Authorization: Bearer; a URL leva a senha no #fragmento, que não vai ao servidor;
// - comandos (POST) exigem Origin exato e JSON; sem CORS;
// - CSP rígida, sem cache, sem referrer; a página mostra textos de terceiros só como texto;
// - o overlay nunca recebe comandos. Se a porta estiver ocupada, só o painel desliga.
import { randomBytes, timingSafeEqual } from 'node:crypto';
import http from 'node:http';
import path from 'node:path';
import { monitorEventLoopDelay } from 'node:perf_hooks';
import express from 'express';
import { ROOT_DIR, config, log } from './config.js';
import { controleIA, iaDisponivel } from './llm.js';
import { protegido } from './fila-politica.js';
import { sanitizeName, ttsEmPausa } from './tts.js';

const CABECALHOS = {
  'Content-Security-Policy':
    "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self' data:; " +
    "frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
  'Cache-Control': 'no-store',
  'Referrer-Policy': 'no-referrer',
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
};

/** Senha a usar: a do .env (se forte o bastante) ou uma aleatória de 24 bytes. */
export function escolherToken(configurado) {
  if (configurado && configurado.length >= 16) return configurado;
  if (configurado) log('painel', '⚠ PAINEL_TOKEN curto demais (mínimo 16 caracteres): usando uma senha gerada agora');
  return randomBytes(24).toString('base64url');
}

function mesmoToken(recebido, esperado) {
  const a = Buffer.from(String(recebido || ''));
  const b = Buffer.from(esperado);
  return a.length === b.length && timingSafeEqual(a, b);
}

/**
 * Liga o painel. Devolve { porta, token, parar } ou null se não conseguiu (porta ocupada).
 * @param {{ orq: any, sessao: any, tiktok: any, obs: any, overlay?: any, memoria?: any, diretor?: any, cortes?: any }} pecas
 */
export async function iniciarPainel({ orq, sessao, tiktok, obs, overlay = null, memoria = null, diretor = null, cortes = null }) {
  const token = escolherToken(config.painel.token);
  let host = ''; // "127.0.0.1:<porta>", definido depois de escutar
  const atraso = monitorEventLoopDelay({ resolution: 20 });
  atraso.enable();

  // Contadores da live (pelo ponto de escuta; nada de texto de chat guardado)
  const contadores = { eventos: {}, anuncios: 0, descartes: 0 };
  const descartesRecentes = [];
  const contar = (e) => (contadores.eventos[e.tipo] = (contadores.eventos[e.tipo] || 0) + 1);
  const anunciou = () => contadores.anuncios++;
  const descartou = (d) => {
    contadores.descartes++;
    // Meta, desafio e ocioso não têm pessoa: sem a guarda, sanitizeName devolve "amigo"
    descartesRecentes.unshift({ tipo: d.tipo, quem: d.dados?.user ? sanitizeName(d.dados.user) : '', quando: Date.now() });
    descartesRecentes.length = Math.min(descartesRecentes.length, 5);
  };
  orq.eventos.on('evento', contar);
  orq.eventos.on('anuncio', anunciou);
  orq.eventos.on('descarte', descartou);

  // Estado explícito e mínimo (nunca o config, a sessão ou eventos inteiros)
  function estado() {
    const fila = orq.queue;
    const agora = Date.now();
    const ap = fila.apresentacao;
    const proximos = [...fila.items]
      .sort((a, b) => b.priority - a.priority || a.seq - b.seq)
      .slice(0, 6)
      .map((it) => ({ tipo: it.event.type, quem: it.event.user ? sanitizeName(it.event.user) : '' }));
    const ms = (ns) => Math.round(ns / 1e6);
    return {
      live: {
        noAr: orq.liveNoAr,
        modo: config.simulator ? 'simulador' : 'live',
        espectadores: tiktok.currentViewers || 0,
      },
      fila: {
        estado: fila.estado,
        tamanho: fila.size,
        protegidos: fila.items.filter((it) => protegido(it.event)).length,
        maisAntigoSeg: fila.items.length ? Math.round((agora - Math.min(...fila.items.map((it) => it.at))) / 1000) : 0,
        proximos,
        apresentacao: ap
          ? { id: ap.id, tipo: ap.announcement.type, quem: ap.announcement.nome || '', frase: ap.announcement.phrase || '' }
          : null,
      },
      ia: {
        configurada: config.llm.enabled,
        comentarios: config.llm.comments,
        disponivel: iaDisponivel(),
        silenciada: controleIA.silenciada,
        chatSuspenso: controleIA.chatSuspenso,
      },
      voz: { emPausa: ttsEmPausa() },
      obs: { conectado: !!obs.connected, manual: !!obs.modoManual },
      meta: sessao.progressoMeta(),
      desafio: sessao.desafioParaOverlay(),
      contadores,
      descartesRecentes,
      desempenho: { atrasoP95ms: ms(atraso.percentile(95)), atrasoP99ms: ms(atraso.percentile(99)) },
      memoria: memoria ? memoria.estado() : null,
      diretor: diretor ? diretor.estado() : null,
      cortes: cortes ? cortes.estado() : null,
    };
  }

  // Cada comando devolve [fez?, mensagem]: a página mostra diferente o que não teve efeito
  const feito = (deu, sim, nao) => [!!deu, deu ? sim : nao];
  const mudarIA = (campo, valor, mensagem) => {
    controleIA[campo] = valor;
    overlay?.atualizarConfig?.(); // o banner para (ou volta) a prometer resposta já, não em 20 s
    return [true, mensagem];
  };
  const comandos = {
    pausar: () => feito(orq.queue.pausar(), 'Fila pausada: a fala atual termina e nada novo começa.', 'A fila já estava pausada.'),
    retomar: () => feito(orq.queue.retomar(), 'Fila retomada.', 'A fila não estava pausada.'),
    interromper: ({ id }) =>
      feito(orq.queue.interromper(Number.isInteger(id) ? id : undefined), 'Fala interrompida.', 'Essa fala já tinha terminado.'),
    silenciar_ia: () => mudarIA('silenciada', true, 'IA silenciada: só frases fixas até reativar.'),
    reativar_ia: () => mudarIA('silenciada', false, 'IA reativada.'),
    suspender_chat: () => mudarIA('chatSuspenso', true, 'Respostas ao chat suspensas (agradecimentos continuam).'),
    retomar_chat: () => mudarIA('chatSuspenso', false, 'Respostas ao chat retomadas.'),
    desafio_agora: () =>
      feito(
        orq.tickDesafio(),
        'Desafio lançado: a janela abre quando o Teddy anunciar.',
        'Agora não dá: a live precisa estar no ar, sem fila, sem pausa e sem outro desafio.'
      ),
    proxima_danca: async () =>
      feito(await obs.proximaDanca?.(), 'Trocando de dança.', 'Agora não dá: OBS desconectado, cena manual ou fala em andamento.'),
  };

  const app = express();
  app.disable('x-powered-by');
  app.use((req, res, next) => {
    res.set(CABECALHOS);
    if (req.headers.host !== host) return res.status(421).type('text').send('Host inválido');
    next();
  });
  app.use(express.static(path.join(ROOT_DIR, 'painel'), { index: 'index.html' }));
  app.use('/api', (req, res, next) => {
    const auth = req.headers.authorization || '';
    if (!auth.startsWith('Bearer ') || !mesmoToken(auth.slice(7), token)) {
      return res.status(401).json({ ok: false, mensagem: 'Senha do painel ausente ou errada.' });
    }
    next();
  });
  app.get('/api/estado', (req, res) => res.json(estado()));
  app.post(
    '/api/comando',
    (req, res, next) => {
      if (req.headers.origin !== `http://${host}`) return res.status(403).json({ ok: false, mensagem: 'Origem inválida.' });
      if (!req.is('application/json')) return res.status(415).json({ ok: false, mensagem: 'Envie JSON.' });
      next();
    },
    express.json({ limit: '2kb' }),
    async (req, res) => {
      const acao = req.body?.acao;
      const fazer = Object.hasOwn(comandos, acao) ? comandos[acao] : null;
      if (!fazer) return res.status(400).json({ ok: false, mensagem: 'Comando desconhecido.' });
      try {
        const [fez, mensagem] = await fazer(req.body || {});
        log('painel', `comando "${acao}": ${mensagem}`);
        res.json({ ok: true, feito: fez, mensagem });
      } catch (e) {
        res.status(500).json({ ok: false, mensagem: `Falhou: ${e.message}` });
      }
    }
  );

  // Corpo inválido ou grande demais: o padrão do express era uma página HTML com o caminho dos
  // arquivos, que o painel nem conseguia ler. (O Express reconhece este tratador pelos 4 parâmetros.)
  app.use((/** @type {any} */ e, req, res, next) => {
    if (res.headersSent) return next(e);
    res.status(e.status || 500).json({ ok: false, mensagem: 'Pedido inválido.' });
  });

  const servidor = http.createServer(app);
  const escutando = await new Promise((resolve) => {
    servidor.once('error', (/** @type {NodeJS.ErrnoException} */ e) => {
      log('painel', `⚠ painel desligado: não consegui abrir a porta ${config.painel.port} (${e.code || e.message}). A live segue normal.`);
      resolve(false);
    });
    servidor.listen(config.painel.port, '127.0.0.1', () => resolve(true));
  });
  const desligar = () => {
    atraso.disable();
    orq.eventos.off('evento', contar);
    orq.eventos.off('anuncio', anunciou);
    orq.eventos.off('descarte', descartou);
  };
  if (!escutando) {
    desligar();
    return null;
  }
  const porta = /** @type {import('node:net').AddressInfo} */ (servidor.address()).port;
  host = `127.0.0.1:${porta}`;
  // A URL com a senha aparece uma vez aqui, para o operador; não vai para arquivo nenhum
  log('painel', `painel do operador: http://${host}/#token=${token}`);
  log('painel', '(não mostre esta janela na transmissão: a URL acima contém a senha do painel)');

  return {
    porta,
    token,
    async parar() {
      desligar();
      // O navegador mantém conexões abertas de reserva; o close() sozinho esperava por elas, e
      // o Ctrl+C ficava preso com o overlay e o OBS ainda ligados.
      const fechou = new Promise((r) => servidor.close(() => r(undefined)));
      servidor.closeAllConnections();
      await fechou;
    },
  };
}
