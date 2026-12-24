// Interface e simulador: o que o dono e quem assiste veem — overlay, painel (página e
// servidor), falas que prometem alguma coisa, simulador e estúdio de ensaio.
// As páginas rodam aqui num DOM falso mínimo (só o que elas usam), com relógio simulado.
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { mock, test } from 'node:test';
import vm from 'node:vm';
import { config } from '../src/config.js';
import { DESAFIOS } from '../src/desafio.js';
import { criarDiretor } from '../src/diretor.js';
import { buildAnnouncement } from '../src/frases.js';
import { controleIA } from '../src/llm.js';
import { abrirMemoria } from '../src/memoria.js';
import { criarOrquestracao } from '../src/orquestracao.js';
import { OverlayServer } from '../src/overlay-server.js';
import { audioDurationSeconds } from '../src/player.js';
import { SessaoLive } from '../src/sessao.js';
import { TikTokSource } from '../src/tiktok.js';
import { sanitizeName } from '../src/tts.js';

// Sorteio com semente (mulberry32): o simulador é aleatório, o teste não pode ser.
function sorteio(semente) {
  let a = semente >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ---------- simulador ----------

const CONFIG_SIMULADOR = {
  simulator: true,
  thankFollows: true,
  thankLikes: true,
  welcomeEvery: 10,
  idlePromptSeconds: 40,
  milestoneEvery: 10,
  queueDropWelcomeAfter: 3,
  likesThreshold: 50,
  logChat: false,
  meta: { type: 'followers', target: 5, step: 5 },
  challenge: { everyMin: 6, windowSec: 90 },
};

/**
 * Roda o simulador de verdade (TikTokSource -> sessão -> fila -> anúncio) por N minutos de
 * relógio simulado, com os mesmos timers do teddy.js. Só a voz é falsa: cada fala "dura" 6 s
 * (ou o que falaMs disser), depois de 3 s de preparo.
 */
async function rodarSimulador({ semente, minutos = 10, extra = {}, comDiretor = false, falaMs = (_a) => 6000 }) {
  const antes = { ...config };
  Object.assign(config, CONFIG_SIMULADOR, { llm: { ...config.llm, enabled: true, comments: true } }, extra);
  mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: 1_766_600_000_000 });
  mock.method(Math, 'random', sorteio(semente));
  mock.method(console, 'log', () => {});
  const anuncios = [];
  const eventos = [];
  let orq;
  let fonte;
  try {
    const depois = (ms) => new Promise((r) => setTimeout(r, ms));
    const sessao = new SessaoLive();
    orq = criarOrquestracao({
      sessao,
      overlay: { broadcast() {}, atualizarConfig() {}, definirEstado() {} },
      obs: { celebrate() {}, showTemporary() {} },
      opcoesFila: {
        _preparar: async (ev) => {
          await depois(3000);
          return { announcement: buildAnnouncement(ev), audioFiles: [], duracoes: [] };
        },
        _tocar: (a) => depois(falaMs(a)),
      },
    });
    orq.eventos.on('anuncio', (a) => anuncios.push({ em: Date.now(), ...a }));
    orq.eventos.on('evento', (e) => eventos.push(e));
    fonte = new TikTokSource();
    orq.ligarTikTok(fonte);
    if (comDiretor) {
      const diretor = criarDiretor({ orq });
      setInterval(() => diretor.tick(), 5000);
    } else if (config.challenge.everyMin > 0) {
      setInterval(() => orq.tickDesafio(), config.challenge.everyMin * 60 * 1000);
    }
    await fonte.start();
    if (!comDiretor) setInterval(() => orq.tickOcioso(), 5000);
    for (let s = 0; s < minutos * 60; s++) {
      mock.timers.tick(1000);
      await new Promise((r) => setImmediate(r));
    }
  } finally {
    fonte?.stop();
    orq?.queue.stop();
    mock.timers.reset();
    mock.restoreAll();
    Object.assign(config, antes);
  }
  const tipos = new Set(anuncios.map((a) => (a.type === 'gift' && a.big ? 'presentao' : a.type)));
  return { anuncios, eventos, tipos };
}

const SEMENTES = Array.from({ length: 12 }, (_, i) => 101 + i * 37);
const TUDO = ['gift', 'presentao', 'follow', 'share', 'likes', 'comment', 'join', 'idle', 'milestone', 'meta', 'challenge', 'challenge_win'];

test('simulador: em 10 minutos o dono vê todos os recursos, inclusive meta batida e desafio vencido', async () => {
  for (const semente of SEMENTES) {
    const { tipos } = await rodarSimulador({ semente });
    const faltou = TUDO.filter((t) => !tipos.has(t));
    assert.deepEqual(faltou, [], `semente ${semente}: não apareceu ${faltou.join(', ')}`);
  }
});

test('simulador com o diretor automático: desafio vencido, meta e boas-vindas coletivas em 10 minutos', async () => {
  for (const semente of SEMENTES.slice(0, 6)) {
    const { tipos } = await rodarSimulador({ semente, comDiretor: true });
    const faltou = ['challenge', 'challenge_win', 'meta', 'coletiva', 'idle'].filter((t) => !tipos.has(t));
    assert.deepEqual(faltou, [], `semente ${semente}: não apareceu ${faltou.join(', ')}`);
  }
});

test('simulador: com falas longas (voz lenta, vinheta de 20 s) o desafio e a meta ainda acontecem', async () => {
  const falaMs = (a) => (a.big ? 20_000 : 12_000);
  for (const semente of SEMENTES) {
    const { tipos } = await rodarSimulador({ semente, falaMs });
    const faltou = ['presentao', 'meta', 'challenge', 'challenge_win'].filter((t) => !tipos.has(t));
    assert.deepEqual(faltou, [], `semente ${semente}: não apareceu ${faltou.join(', ')}`);
  }
});

test('simulador: pessoas fictícias com id (como na live), follow nunca repetido e sem id numérico', async () => {
  const { eventos } = await rodarSimulador({ semente: 7, minutos: 30 });
  const comPessoa = eventos.filter((e) => e.dados.user);
  assert.ok(comPessoa.length > 100);
  for (const { dados } of comPessoa) {
    assert.ok(dados.id, `${dados.user} tem id`);
    assert.equal(dados.idNum, null, 'id numérico alimentaria a memória de espectadores');
    assert.notEqual(sanitizeName(dados.user), 'amigo', `"${dados.user}" passa pela moderação de apelido`);
  }
  const seguidores = eventos.filter((e) => e.tipo === 'follow').map((e) => e.dados.id);
  assert.equal(new Set(seguidores).size, seguidores.length, 'a sessão ignora follow repetido da mesma pessoa');
});

test('simulador: as respostas ao desafio vêm de pessoas diferentes e cobrem todos os gatilhos', async () => {
  const { anuncios, eventos } = await rodarSimulador({ semente: 11, minutos: 8 });
  const lancado = anuncios.findIndex((a) => a.type === 'challenge');
  const vencedores = anuncios.filter((a) => a.type === 'challenge_win');
  assert.ok(lancado >= 0);
  assert.equal(vencedores.length, 1, 'um desafio, um vencedor');
  const gatilhos = DESAFIOS.map((d) => d.trigger);
  const respostas = eventos.filter((e) => e.tipo === 'comment' && gatilhos.includes(e.dados.text)).slice(-gatilhos.length);
  assert.deepEqual(new Set(respostas.map((e) => e.dados.text)), new Set(gatilhos));
  assert.equal(new Set(respostas.map((e) => e.dados.id)).size, gatilhos.length);
});

// ---------- falas que prometem o que está desligado ----------

function falasDeOcioso() {
  const falas = new Set();
  for (let i = 0; i < 300; i++) falas.add(buildAnnouncement({ type: 'idle' }).phrase);
  return [...falas];
}
const PROMETE_RESPOSTA = /respondo|converso/i;
const PROMETE_LIKES = /likes!/i;

test('puxar papo não promete resposta nem moonwalk por likes quando isso está desligado', () => {
  const antes = { llm: config.llm, thankLikes: config.thankLikes };
  try {
    config.llm = { ...antes.llm, enabled: false, comments: true };
    config.thankLikes = false;
    const desligado = falasDeOcioso();
    assert.ok(desligado.length >= 2, 'ainda há variedade');
    assert.ok(!desligado.some((f) => PROMETE_RESPOSTA.test(f)), desligado.join(' | '));
    assert.ok(!desligado.some((f) => PROMETE_LIKES.test(f)), desligado.join(' | '));

    config.llm = { ...antes.llm, enabled: true, comments: true };
    config.thankLikes = true;
    const ligado = falasDeOcioso();
    assert.ok(ligado.some((f) => PROMETE_RESPOSTA.test(f)) && ligado.some((f) => PROMETE_LIKES.test(f)));

    controleIA.chatSuspenso = true;
    assert.ok(!falasDeOcioso().some((f) => PROMETE_RESPOSTA.test(f)), 'chat suspenso no painel');
  } finally {
    controleIA.chatSuspenso = false;
    Object.assign(config, antes);
  }
});

// ---------- servidor do overlay ----------

function configDoOverlay(estado = () => []) {
  const servidor = new OverlayServer();
  servidor.definirEstado(estado);
  const enviadas = [];
  servidor.broadcast = (m) => enviadas.push(m);
  servidor.atualizarConfig();
  return enviadas[0];
}

test('banner: com o chat suspenso no painel, o overlay deixa de prometer resposta', () => {
  const antes = config.llm;
  try {
    config.llm = { ...antes, enabled: true, comments: true };
    assert.equal(configDoOverlay().respondeChat, true);
    controleIA.chatSuspenso = true;
    assert.equal(configDoOverlay().respondeChat, false);
  } finally {
    controleIA.chatSuspenso = false;
    config.llm = antes;
  }
});

test('configuração do overlay diz se há meta e desafio valendo (o que não vale mais sai da tela)', () => {
  const vazio = configDoOverlay();
  assert.equal(vazio.temMeta, false);
  assert.equal(vazio.desafioAberto, false);
  const cheio = configDoOverlay(() => [{ type: 'meta_progress' }, { type: 'challenge' }]);
  assert.equal(cheio.temMeta, true);
  assert.equal(cheio.desafioAberto, true);
  const comErro = configDoOverlay(() => {
    throw new Error('estado indisponível');
  });
  assert.equal(comErro.type, 'overlay_config', 'erro no estado não derruba a configuração');
});

// ---------- páginas (overlay e painel) num DOM falso mínimo ----------

class Elemento {
  constructor(documento, id = '') {
    Object.assign(this, { documento, id, style: {}, filhos: [], ouvintes: {}, hidden: false, disabled: false, offsetWidth: 0, offsetHeight: 0 });
    const classes = new Set();
    this.classList = {
      add: (...c) => c.forEach((x) => classes.add(x)),
      remove: (...c) => c.forEach((x) => classes.delete(x)),
      contains: (c) => classes.has(c),
      toggle: (c, liga) => (liga ? classes.add(c) : classes.delete(c)),
    };
    this.classes = classes;
  }
  set className(v) {
    this.classes.clear();
    String(v).split(/\s+/).filter(Boolean).forEach((c) => this.classes.add(c));
  }
  get className() {
    return [...this.classes].join(' ');
  }
  set textContent(v) {
    this.filhos = v === '' ? [] : [String(v)];
  }
  get textContent() {
    return this.filhos.map((f) => (typeof f === 'string' ? f : f.textContent)).join('');
  }
  replaceChildren(...f) {
    this.filhos = f;
  }
  append(...f) {
    this.filhos.push(...f);
  }
  appendChild(f) {
    this.filhos.push(f);
    return f;
  }
  remove() {}
  setAttribute() {}
  addEventListener(tipo, fn) {
    this.ouvintes[tipo] = fn;
  }
  focus() {
    this.documento.activeElement = this;
  }
}

function documentoFalso() {
  const porId = new Map();
  const documento = {
    activeElement: null,
    createElement: () => new Elemento(documento),
    getElementById(id) {
      if (!porId.has(id)) porId.set(id, new Elemento(documento, id));
      return porId.get(id);
    },
    querySelectorAll: (seletor) => (seletor === 'button' ? [...porId.values()].filter((e) => e.id.startsWith('b-')) : []),
  };
  documento.body = new Elemento(documento);
  return documento;
}

/** Roda o script da página com relógio simulado e as peças de navegador que ela usa. */
function abrirPagina(codigo, extras) {
  const documento = documentoFalso();
  const janela = {};
  const contexto = {
    document: documento,
    console: { error() {}, log() {} },
    URLSearchParams, URL, Math, JSON,
    Date, setTimeout, clearTimeout, setInterval, clearInterval, // já são os simulados
    addEventListener: (tipo, fn) => (janela[tipo] = fn),
    ...extras,
  };
  vm.runInNewContext(codigo, contexto);
  return { documento, el: (id) => documento.getElementById(id), janela };
}
const escoar = async () => {
  for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r));
};
// Em passos curtos: num tick só, um timer criado dentro de outro contaria a partir do fim do tick
const avancar = (ms) => {
  for (let i = 0; i < ms; i += 100) mock.timers.tick(100);
};
const comRelogio = (fn) => async () => {
  mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: 1_766_600_000_000 });
  try {
    await fn();
  } finally {
    mock.timers.reset();
  }
};

function abrirOverlay({ host = 'localhost:3000', busca = '' } = {}) {
  const html = fs.readFileSync(new URL('../overlay/index.html', import.meta.url), 'utf8');
  const conexoes = [];
  class WebSocketFalso {
    constructor(url) {
      if (!/^ws:\/\/[^/]/.test(url)) throw new SyntaxError(`URL inválida: ${url}`); // como no navegador
      this.url = url;
      conexoes.push(this);
    }
    close() {
      this.onclose?.();
    }
  }
  const pagina = abrirPagina(html.match(/<script>([\s\S]*)<\/script>/)[1], {
    WebSocket: WebSocketFalso,
    location: { host, search: busca },
  });
  const ultima = () => conexoes[conexoes.length - 1];
  return {
    ...pagina,
    conexoes,
    ultima,
    receber: (msg) => ultima().onmessage({ data: JSON.stringify(msg) }),
    cardNaTela: () => pagina.el('card').classList.contains('show'),
  };
}
const CONFIG_LIGADA = {
  type: 'overlay_config', respondeChat: true, agradeceFollows: true, agradeceLikes: true, temVinheta: true, temMeta: true, desafioAberto: true,
};

test('overlay: desafio que não vale mais sai da tela e não volta depois de outro card', comRelogio(() => {
  const o = abrirOverlay();
  o.receber(CONFIG_LIGADA);
  o.receber({ type: 'challenge', trigger: 'TEDDY', overlaySeconds: 90 });
  avancar(5000);
  assert.equal(o.cardNaTela(), true);
  o.receber({ ...CONFIG_LIGADA, desafioAberto: false }); // a live caiu, ou alguém já venceu
  assert.equal(o.cardNaTela(), false, 'o card do desafio encerrado saiu');
  o.receber({ type: 'follow', nome: 'Ana', overlaySeconds: 5 });
  avancar(7000);
  assert.equal(o.cardNaTela(), false, 'e não voltou depois do card do follow');
}));

test('overlay: desafio atropelado por outro card volta enquanto valer', comRelogio(() => {
  const o = abrirOverlay();
  o.receber({ type: 'challenge', trigger: 'TEDDY', overlaySeconds: 90 });
  avancar(5000);
  o.receber({ type: 'follow', nome: 'Ana', overlaySeconds: 5 });
  assert.equal(o.el('nome').textContent, 'Ana');
  avancar(7000);
  assert.equal(o.el('nome').textContent, 'TEDDY');
  assert.equal(o.cardNaTela(), true);
  avancar(90_000);
  assert.equal(o.cardNaTela(), false);
}));

test('overlay: barra da meta some quando o Teddy volta com a meta desligada', comRelogio(() => {
  const o = abrirOverlay();
  o.receber({ type: 'meta_progress', current: 3, target: 5, label: 'Seguidores: 3/5' });
  assert.equal(o.el('meta').style.display, 'block');
  o.ultima().close();
  avancar(2000);
  o.receber({ ...CONFIG_LIGADA, temMeta: false, desafioAberto: false });
  assert.equal(o.el('meta').style.display, 'none');
}));

test('overlay: banner troca logo a promessa que deixou de valer', comRelogio(() => {
  const o = abrirOverlay();
  o.receber(CONFIG_LIGADA);
  for (let i = 0; i < 100 && !/responde você/.test(o.el('banner').textContent); i++) avancar(1000);
  assert.match(o.el('banner').textContent, /responde você/);
  o.receber({ ...CONFIG_LIGADA, respondeChat: false });
  avancar(600);
  assert.doesNotMatch(o.el('banner').textContent, /responde você/);
}));

test('overlay: com o Teddy fora do ar o banner para de prometer; ao voltar, retoma', comRelogio(() => {
  const o = abrirOverlay();
  o.receber(CONFIG_LIGADA);
  o.ultima().close();
  const vistos = new Set();
  avancar(20_000); // reinício rápido não muda nada; depois disso, só a apresentação
  for (let i = 0; i < 16; i++) {
    avancar(1000);
    if (i % 2 === 0) o.ultima().close(); // cada tentativa de reconexão falha
    vistos.add(o.el('banner').textContent);
  }
  assert.deepEqual([...vistos].filter((t) => /manda|segue|compartilha|comenta/i.test(t)), []);
  avancar(2000);
  o.ultima().onopen?.();
  o.receber(CONFIG_LIGADA);
  avancar(9000);
  avancar(9000);
  assert.match(o.el('banner').textContent, /manda|segue|compartilha|comenta|presente/i);
}));

test('overlay: aberto direto do arquivo, o ?demo funciona (sem servidor)', comRelogio(() => {
  const o = abrirOverlay({ host: '', busca: '?demo=1' });
  avancar(1000);
  assert.equal(o.cardNaTela(), true);
}));

test('overlay: tipo desconhecido não abre card; texto de terceiro entra como texto', comRelogio(() => {
  const o = abrirOverlay();
  o.receber({ type: 'novidade', nome: 'Ana' });
  assert.equal(o.cardNaTela(), false);
  o.receber({ type: 'comment', nome: '<b>Ana</b>', commentText: '<img src=x onerror=alert(1)>', overlaySeconds: 5 });
  assert.equal(o.el('nome').textContent, '<b>Ana</b>');
  assert.match(o.el('presente').textContent, /<img src=x onerror=alert\(1\)>/);
}));

const ESTADO_PAINEL = {
  live: { noAr: true, modo: 'live', espectadores: 12 },
  fila: { estado: 'livre', tamanho: 0, protegidos: 0, maisAntigoSeg: 0, proximos: [], apresentacao: null },
  ia: { configurada: true, comentarios: true, disponivel: true, silenciada: false, chatSuspenso: false },
  voz: { emPausa: false },
  obs: { conectado: true, manual: false },
  meta: null,
  desafio: null,
  contadores: { eventos: {}, anuncios: 0, descartes: 0 },
  descartesRecentes: [],
  desempenho: { atrasoP95ms: 20, atrasoP99ms: 21 },
  memoria: null, diretor: null, cortes: null,
};
const respostaJson = (corpo, status = 200) => ({ status, ok: status < 400, json: async () => corpo });

function abrirPainel({ responder, hash = '#token=senha-antiga' }) {
  const guardado = {};
  const pedidos = [];
  const location = { hash, pathname: '/' };
  const pagina = abrirPagina(fs.readFileSync(new URL('../painel/painel.js', import.meta.url), 'utf8'), {
    location,
    history: { replaceState: () => (location.hash = '') },
    sessionStorage: { getItem: (k) => guardado[k] ?? null, setItem: (k, v) => (guardado[k] = v) },
    // Mesmo contrato do navegador, com o relógio simulado
    AbortSignal: {
      timeout(ms) {
        const c = new AbortController();
        setTimeout(() => c.abort(new DOMException('tempo esgotado', 'TimeoutError')), ms);
        return c.signal;
      },
    },
    fetch: (url, opcoes = {}) => {
      pedidos.push({ url, ...opcoes });
      return new Promise((ok, falhou) => {
        opcoes.signal?.addEventListener('abort', () => falhou(opcoes.signal.reason));
        Promise.resolve(responder(url, opcoes)).then((r) => r && ok(r), falhou);
      });
    },
  });
  const passar = async (ms) => {
    for (let i = 0; i < ms; i += 1000) {
      avancar(1000);
      await escoar();
    }
  };
  return { ...pagina, pedidos, location, passar };
}

test('painel: colar na mesma aba a URL nova (Teddy reiniciado) troca a senha', comRelogio(async () => {
  const p = abrirPainel({
    responder: (_u, o) => (o.headers.Authorization === 'Bearer senha-nova' ? respostaJson(ESTADO_PAINEL) : respostaJson({ ok: false }, 401)),
  });
  await escoar();
  assert.match(p.el('aviso').textContent, /Senha/);
  p.location.hash = '#token=senha-nova'; // só o fragmento muda: o navegador não recarrega a página
  p.janela.hashchange?.();
  await p.passar(1000);
  assert.equal(p.pedidos.at(-1).headers.Authorization, 'Bearer senha-nova');
  assert.equal(p.el('aviso').textContent, '');
  assert.equal(p.location.hash, '', 'a senha sai da barra de endereço');
}));

test('painel: Teddy travado (não responde) vira aviso, e o painel volta sozinho', comRelogio(async () => {
  let travado = false;
  const p = abrirPainel({ responder: () => (travado ? null : respostaJson(ESTADO_PAINEL)) });
  await escoar();
  assert.equal(p.el('b-pausar').disabled, false);
  travado = true;
  await p.passar(8000);
  assert.match(p.el('aviso').textContent, /Sem contato/);
  assert.equal(p.el('b-pausar').disabled, true, 'botão que não teria efeito fica desligado');
  assert.equal(p.documento.body.classList.contains('desatualizado'), true, 'o estado na tela é marcado como velho');
  travado = false;
  await p.passar(8000);
  assert.equal(p.el('aviso').textContent, '');
  assert.equal(p.el('b-pausar').disabled, false);
  assert.equal(p.documento.body.classList.contains('desatualizado'), false);
}));

test('painel: comando que falha explica em português e fica marcado como problema', comRelogio(async () => {
  let resposta = () => Promise.reject(new TypeError('Failed to fetch'));
  const p = abrirPainel({ responder: (url) => (url === '/api/comando' ? resposta() : respostaJson(ESTADO_PAINEL)) });
  await escoar();
  await p.el('b-danca').ouvintes.click();
  await escoar();
  assert.match(p.el('retorno').textContent, /Sem contato/);
  assert.equal(p.el('retorno').classList.contains('ruim'), true);
  resposta = () => ({ status: 500, ok: false, json: async () => JSON.parse('<html>') });
  await p.el('b-danca').ouvintes.click();
  await escoar();
  assert.match(p.el('retorno').textContent, /500/);
  resposta = () => respostaJson({ ok: true, feito: false, mensagem: 'Agora não dá.' });
  await p.el('b-danca').ouvintes.click();
  await escoar();
  assert.equal(p.el('retorno').textContent, 'Agora não dá.');
  assert.equal(p.el('retorno').classList.contains('ruim'), true);
}));

test('painel: quem usa o teclado não perde o foco quando o botão se desliga', comRelogio(async () => {
  let estado = ESTADO_PAINEL;
  const p = abrirPainel({
    responder: (url) => {
      if (url !== '/api/comando') return respostaJson(estado);
      estado = { ...ESTADO_PAINEL, fila: { ...ESTADO_PAINEL.fila, estado: 'pausada' } };
      return respostaJson({ ok: true, feito: true, mensagem: 'Fila pausada.' });
    },
  });
  await escoar();
  p.el('b-pausar').focus();
  await p.el('b-pausar').ouvintes.click();
  await p.passar(1000);
  assert.equal(p.el('b-pausar').disabled, true);
  assert.equal(p.documento.activeElement.id, 'b-retomar');
}));

// ---------- player, memória ----------

test('duração do áudio: saída do ffprobe que chega depois do fim do processo não se perde', async () => {
  const processo = Object.assign(new EventEmitter(), { stdout: new EventEmitter(), kill() {} });
  const duracao = audioDurationSeconds('fala.mp3', () => processo);
  processo.emit('exit', 0); // no Node, "exit" pode vir antes do resto da saída; "close" é o fim de tudo
  processo.stdout.emit('data', '3.42\n');
  processo.emit('close', 0);
  assert.equal(await duracao, 3.42);
});

test('memória com defeito de gravação ainda atende !esquecer (e volta ao normal se gravar)', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'teddy-interface-'));
  const memoria = await abrirMemoria({ dir, log: () => {} });
  try {
    memoria.definirSala('sala-1');
    const pedido = (text, msgId) => memoria.tratarComando({ idNum: '1000001', text, criadoEm: String(Date.now()), msgId });
    assert.equal(pedido('!lembrar', '1').resultado, 'aderiu');
    memoria.registrarPresenca('1000001');
    const atualizar = memoria.sql.atualizar;
    memoria.sql.atualizar = { run: () => { throw new Error('disco cheio'); } };
    memoria.descarregar();
    memoria.sql.atualizar = atualizar;
    assert.equal(memoria.estado().estado, 'degradada');
    assert.equal(pedido('!esquecer', '2').resultado, 'esqueceu', 'pedido de exclusão não pode ser ignorado');
    assert.equal(memoria.estado().pessoas, 0);
    assert.equal(memoria.estado().estado, 'ok');
  } finally {
    memoria.fechar();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
