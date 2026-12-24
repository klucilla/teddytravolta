// Diretor automático: decide pelo ritmo (agitado / morno / parado), respeita fila, pausa,
// live fora do ar e os respiros; nunca empilha fala.
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { test } from 'node:test';
import { config } from '../src/config.js';
import { criarDiretor, RITMO } from '../src/diretor.js';
import { buildAnnouncement } from '../src/frases.js';
import { ligarExtras } from '../src/extras.js';
import { criarOrquestracao } from '../src/orquestracao.js';
import { SessaoLive } from '../src/sessao.js';

function montar({ everyMin = 5, idle = 40, welcomeEvery = 10, ia = false } = {}) {
  const relogio = { t: 1_766_246_400_000 };
  const agora = () => relogio.t;
  const cfg = { ...config, welcomeEvery, idlePromptSeconds: idle, challenge: { ...config.challenge, everyMin }, llm: { ...config.llm, enabled: ia, comments: ia } };
  const sessao = new SessaoLive({ agora, cfg });
  const preparados = [];
  const orq = criarOrquestracao({
    sessao,
    overlay: { broadcast() {}, atualizarConfig() {}, definirEstado() {} },
    obs: { celebrate() {}, showTemporary() {} },
    cfg,
    agora,
    // Não toca nada: só registra o que o diretor pôs na fila
    opcoesFila: { _preparar: async (ev) => (preparados.push(ev), null) },
  });
  const tiktok = new EventEmitter();
  orq.ligarTikTok(tiktok);
  tiktok.emit('connected', { mode: 'simulator', roomId: 's', novaSala: true, primeira: true });
  const diretor = criarDiretor({ orq, cfg, agora });
  const passo = (sortear) => diretor.tick(sortear);
  const tipos = () => preparados.map((ev) => ev.type);
  const avancar = (ms) => (relogio.t += ms);
  return { orq, tiktok, diretor, passo, tipos, avancar, relogio, preparados };
}
const escoar = async () => {
  for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r));
};
const desafioFixo = () => ({ trigger: 'disco', anuncio: 'Quem escrever disco primeiro vence!' });

test('parado: puxa papo depois de IDLE_PROMPT_SECONDS sem interação', async () => {
  const { passo, tipos, avancar } = montar({ idle: 40 });
  avancar(10_000);
  assert.equal(passo(), null, 'ainda não deu o tempo do ocioso');
  avancar(35_000);
  assert.equal(passo(), 'puxar papo');
  await escoar();
  assert.deepEqual(tipos(), ['idle']);
});

test('agitado: com o chat fervendo o diretor não fala nada', () => {
  const { tiktok, passo, tipos, avancar } = montar({ idle: 10, everyMin: 1 });
  avancar(120_000);
  for (let i = 0; i < RITMO.AGITADO_COMENTARIOS; i++) tiktok.emit('comment', { user: `p${i}`, text: 'oi' });
  avancar(15_000);
  assert.equal(passo(desafioFixo), null);
  assert.deepEqual(tipos(), []);
});

test('morno: lança o desafio quando o intervalo permite; depois respeita CHALLENGE_EVERY_MIN', async () => {
  const { orq, tiktok, passo, tipos, avancar } = montar({ everyMin: 5, idle: 0 });
  avancar(5 * 60_000);
  tiktok.emit('comment', { user: 'Ana', text: 'boa noite' });
  avancar(10_000);
  assert.equal(passo(desafioFixo), 'desafio-relâmpago');
  await escoar();
  assert.ok(tipos().includes('challenge'));
  orq.queue.onDone({ type: 'challenge' }); // o anúncio "terminou"
  avancar(60_000);
  tiktok.emit('comment', { user: 'Bia', text: 'kkk' });
  avancar(10_000);
  assert.equal(passo(desafioFixo), null, 'outro desafio só depois de 5 minutos');
});

test('com a IA respondendo o chat: espera a resposta e só depois lança o desafio', async () => {
  const { tiktok, passo, tipos, avancar } = montar({ everyMin: 5, idle: 0, ia: true });
  avancar(5 * 60_000);
  tiktok.emit('comment', { user: 'Ana', text: 'boa noite' });
  avancar(10_000);
  assert.equal(passo(desafioFixo), null, 'a resposta à Ana ainda está na fila');
  await escoar();
  assert.deepEqual(tipos(), ['comment']);
  avancar(10_000);
  assert.equal(passo(desafioFixo), 'desafio-relâmpago');
});

test('rajada de entradas: boas-vindas coletivas (sem nomes), uma a cada 3 minutos', async () => {
  const { tiktok, passo, tipos, avancar, preparados } = montar({ welcomeEvery: 1000 });
  for (let i = 0; i < RITMO.RAJADA_ENTRADAS; i++) tiktok.emit('join', { user: `novo${i}` });
  avancar(10_000);
  assert.equal(passo(), 'boas-vindas coletivas');
  await escoar();
  assert.deepEqual(tipos(), ['coletiva']);
  const a = buildAnnouncement(preparados[0]);
  assert.ok(!/novo\d/.test(a.phrase), 'a fala coletiva não cita ninguém');
  for (let i = 0; i < RITMO.RAJADA_ENTRADAS; i++) tiktok.emit('join', { user: `mais${i}` });
  avancar(30_000);
  assert.notEqual(passo(), 'boas-vindas coletivas', 'a próxima coletiva só depois do intervalo');
});

test('não age com a fila ocupada, pausada pelo operador ou com a live fora do ar', () => {
  const { orq, tiktok, passo, avancar } = montar({ idle: 10 });
  avancar(60_000);
  orq.queue.pausar();
  assert.equal(passo(), null, 'pausada pelo operador');
  orq.queue.retomar();
  orq.queue.items.push({ event: { type: 'follow' }, priority: 40, seq: 999, at: Date.now() });
  assert.equal(passo(), null, 'fila ocupada');
  orq.queue.items.length = 0;
  tiktok.emit('disconnected');
  assert.equal(passo(), null, 'live fora do ar');
});

test('respiro: não decide logo depois de uma fala nem duas vezes seguidas', async () => {
  const { orq, passo, avancar } = montar({ idle: 10 });
  avancar(60_000);
  orq.eventos.emit('fim', { type: 'gift' });
  avancar(RITMO.RESPIRO_APOS_FALA_MS - 1000);
  assert.equal(passo(), null, 'logo depois de uma fala');
  avancar(60_000);
  assert.equal(passo(), 'puxar papo');
  await escoar();
  avancar(RITMO.RESPIRO_APOS_DECISAO_MS - 5000);
  assert.equal(passo(), null, 'duas decisões seguidas');
});

test('extras: diretor assume ocioso e desafio; não liga no ensaio', async () => {
  const antes = { ...config.diretor };
  config.diretor.enabled = true;
  try {
    const orq = { eventos: new EventEmitter(), queue: { pausada: false, size: 0, busy: false } };
    const ligado = await ligarExtras({ orq, modoEnsaio: false });
    assert.equal(ligado.diretorAtivo, true);
    await ligado.parar();
    const ensaio = await ligarExtras({ orq, modoEnsaio: true });
    assert.equal(ensaio.diretorAtivo, false);
    await ensaio.parar();
  } finally {
    Object.assign(config.diretor, antes);
  }
});

test('coletiva pelo caminho real: anuncia, mostra a cena de boas-vindas, termina e não cita nomes', async () => {
  const { ThankQueue } = await import('../src/queue.js');
  const { config: cfgReal } = await import('../src/config.js');
  const antes = { audioMudo: cfgReal.audioMudo, cena: cfgReal.obs.sceneWelcome };
  cfgReal.audioMudo = true;
  cfgReal.obs.sceneWelcome = 'boasvindas';
  const cenas = [];
  const sessao = new SessaoLive();
  const orq = criarOrquestracao({
    sessao,
    overlay: { broadcast() {}, atualizarConfig() {}, definirEstado() {} },
    obs: { celebrate() {}, showTemporary: (cena, s) => cenas.push([cena, s]) },
    // Só o preparo é trocado (sem rede): o anúncio vem do construtor real e a
    // apresentação passa pelo #apresentar real da fila (player em modo mudo)
    opcoesFila: {
      _preparar: async (ev) => ({ announcement: buildAnnouncement(ev), audioFiles: ['fala-falsa.mp3'], duracoes: [0.05] }),
    },
  });
  assert.ok(orq.queue instanceof ThankQueue);
  const anuncios = [];
  const fins = [];
  orq.eventos.on('anuncio', (a) => anuncios.push(a));
  orq.eventos.on('fim', (a) => fins.push(a.type));
  try {
    orq.enfileirar({ type: 'coletiva', count: 7 });
    for (let i = 0; i < 100 && fins.length === 0; i++) await new Promise((r) => setTimeout(r, 10));
    assert.equal(anuncios[0]?.type, 'coletiva');
    assert.equal(anuncios[0].nome, 'galera', 'o card mostra "galera", nunca um apelido');
    assert.deepEqual(cenas[0], ['boasvindas', 4]);
    assert.deepEqual(fins, ['coletiva']);
  } finally {
    cfgReal.audioMudo = antes.audioMudo;
    cfgReal.obs.sceneWelcome = antes.cena;
    orq.queue.stop();
  }
});

test('live muito movimentada: eventos antigos não se acumulam enquanto a fila está ocupada', () => {
  const { orq, passo, avancar } = montar({ idle: 40 });
  // Ninguém consulta o ritmo com a fila ocupada: antes, horas de eventos ficavam guardadas e a
  // limpeza de uma vez só parava o programa inteiro por alguns segundos
  for (let i = 0; i < 150_000; i++) {
    avancar(100);
    orq.eventos.emit('evento', { tipo: 'comment', dados: {} });
  }
  const antes = performance.now();
  passo();
  const ms = performance.now() - antes;
  assert.ok(ms < 400, `o primeiro passo depois disso levou ${Math.round(ms)} ms`);
});
