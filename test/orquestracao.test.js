// A ligação real do programa (orquestracao.js): eventos exatos de um TikTok falso passam
// pela sessão, pela fila, pelo overlay e pelo OBS (falsos) — o mesmo caminho do index.js.
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { test } from 'node:test';
import { criarOrquestracao } from '../src/orquestracao.js';
import { SessaoLive } from '../src/sessao.js';

const escoar = async () => {
  for (let i = 0; i < 50; i++) await new Promise((r) => setImmediate(r));
};

function montar(cfgExtra = {}) {
  let agora = 1_000_000;
  const cfg = {
    meta: { type: 'coins', target: 150, step: 300 },
    welcomeEvery: 2,
    challenge: { windowSec: 60 },
    llm: { enabled: false, comments: false, commentBusyViewers: 20, commentEvery: 4 },
    thankFollows: true,
    thankLikes: true,
    idlePromptSeconds: 40,
    logChat: true,
    obs: { sceneShare: 'bar', sceneWelcome: '', sceneMoonwalk: '', sceneTalk: 'fala' },
    ...cfgExtra,
  };
  const relogio = () => agora;
  const sessao = new SessaoLive({ agora: relogio, cfg });
  const overlay = { mensagens: [], estado: null };
  overlay.broadcast = (m) => overlay.mensagens.push(m);
  overlay.configs = 0;
  overlay.atualizarConfig = () => overlay.configs++;
  overlay.definirEstado = (fn) => (overlay.estado = fn);
  const obs = { cenas: [] };
  obs.celebrate = (s) => obs.cenas.push(['comemoracao', s]);
  obs.showTemporary = (c, s) => obs.cenas.push([c, s]);

  const anunciados = [];
  const falas = [];
  const orq = criarOrquestracao({
    sessao,
    overlay,
    obs,
    cfg,
    agora: relogio,
    opcoesFila: {
      _preparar: async (ev) => ({
        announcement: {
          type: ev.type,
          nome: ev.user,
          trigger: ev.trigger,
          coins: ev.coins,
          phrase: ev.type,
          celebrationSeconds: ev.type === 'gift' || ev.type === 'meta' ? 3 : 0,
          shareSeconds: ev.type === 'share' ? 8 : 0,
        },
        audioFiles: [],
        duracoes: [],
      }),
      _tocar: (a) => {
        anunciados.push(a);
        return new Promise((r) => falas.push(r));
      },
    },
  });
  const tiktok = new EventEmitter();
  tiktok.currentViewers = 5;
  orq.ligarTikTok(tiktok);
  const terminarFala = async () => {
    falas.shift()?.();
    await escoar();
  };
  return { orq, tiktok, overlay, obs, anunciados, terminarFala, avancar: (ms) => (agora += ms), sessao };
}

test('presentes somam na meta de coins; o card da meta é anunciado logo depois', async () => {
  const live = montar();
  live.tiktok.emit('connected', { mode: 'live', roomId: 'A', novaSala: true, primeira: true });
  live.tiktok.emit('gift', { user: 'Ana', coins: 100, giftName: 'Disco', valorConhecido: true });
  live.tiktok.emit('gift', { user: 'Bia', coins: 1, giftName: 'Rosa', valorConhecido: true });
  live.tiktok.emit('gift', { user: 'Caio', coins: 1, giftName: 'Rosa', valorConhecido: true });
  live.tiktok.emit('gift', { user: 'Duda', coins: 60, giftName: 'Boné', valorConhecido: true }); // 162 >= 150
  await escoar();
  await live.terminarFala(); // termina a fala da Ana
  assert.equal(live.anunciados[1].type, 'meta', 'meta passa na frente das rosas');
  assert.ok(live.overlay.mensagens.some((m) => m.type === 'meta_progress' && m.current === 162 && m.target === 450));
  assert.ok(live.obs.cenas.some(([c]) => c === 'comemoracao'));
  live.orq.queue.stop();
});

test('presente com valor desconhecido é agradecido mas não soma na meta', async () => {
  const live = montar();
  live.tiktok.emit('connected', { mode: 'live', roomId: 'A', novaSala: true, primeira: true });
  live.tiktok.emit('gift', { user: 'Eva', coins: 0, giftName: 'presente', valorConhecido: false });
  await escoar();
  assert.equal(live.anunciados[0].nome, 'Eva');
  assert.equal(live.sessao.metaAtual, 0);
  live.orq.queue.stop();
});

test('desafio pela ligação real: lançado, anunciado, vencido e o campeão vem na frente', async () => {
  const live = montar();
  live.tiktok.emit('connected', { mode: 'live', roomId: 'A', novaSala: true, primeira: true });
  assert.equal(live.orq.tickDesafio(() => ({ trigger: 'TEDDY', anuncio: 'Desafio!' })), true);
  await escoar(); // o anúncio começa: a janela abre
  live.tiktok.emit('gift', { user: 'Rosa1', coins: 1, giftName: 'Rosa', valorConhecido: true });
  live.tiktok.emit('comment', { user: 'Fã', text: 'boa noite Teddy' }); // não vence
  live.tiktok.emit('comment', { user: 'Luna', text: 'TEDDY!!' }); // vence
  await live.terminarFala(); // termina o anúncio do desafio
  assert.equal(live.anunciados[1].type, 'challenge_win');
  assert.equal(live.anunciados[1].nome, 'Luna');
  assert.equal(live.overlay.estado().some((m) => m.type === 'challenge'), false, 'desafio fechado');
  live.orq.queue.stop();
});

test('follow repetido não agradece de novo nem infla a meta de seguidores', async () => {
  const live = montar({ meta: { type: 'followers', target: 2, step: 2 } });
  live.tiktok.emit('connected', { mode: 'live', roomId: 'A', novaSala: true, primeira: true });
  for (let i = 0; i < 3; i++) live.tiktok.emit('follow', { user: 'Gil', id: 'gil' });
  await escoar();
  assert.equal(live.sessao.metaAtual, 1);
  live.orq.queue.stop();
});

test('ocioso e desafio ficam em pausa com a live desconectada e voltam quando ela volta', async () => {
  const live = montar();
  live.tiktok.emit('connected', { mode: 'live', roomId: 'A', novaSala: true, primeira: true });
  live.tiktok.emit('disconnected');
  live.avancar(60_000);
  assert.equal(live.orq.tickOcioso(), false);
  assert.equal(live.orq.tickDesafio(() => ({ trigger: 'TEDDY', anuncio: 'x' })), false);
  live.tiktok.emit('connected', { mode: 'live', roomId: 'A', novaSala: false, primeira: false });
  live.avancar(41_000);
  assert.equal(live.orq.tickOcioso(), true);
  live.orq.queue.stop();
});

test('entrar na sala não conta como interação (o ocioso dispara mesmo com gente entrando)', async () => {
  const live = montar({ welcomeEvery: 0 });
  live.tiktok.emit('connected', { mode: 'live', roomId: 'A', novaSala: true, primeira: true });
  for (let i = 0; i < 10; i++) {
    live.avancar(5_000);
    live.tiktok.emit('join', { user: `P${i}` });
  }
  assert.equal(live.orq.tickOcioso(), true);
  live.orq.queue.stop();
});

test('outra live zera a meta e manda a barra zerada ao overlay', () => {
  const live = montar();
  live.tiktok.emit('connected', { mode: 'live', roomId: 'A', novaSala: true, primeira: true });
  live.tiktok.emit('gift', { user: 'Ana', coins: 50, giftName: 'x', valorConhecido: true });
  live.tiktok.emit('connected', { mode: 'live', roomId: 'B', novaSala: true, primeira: false });
  assert.deepEqual(live.overlay.mensagens.filter((m) => m.type === 'meta_progress').at(-1).current, 0);
  live.orq.queue.stop();
});

test('live cai com o desafio ainda em preparo: ele não é anunciado para ninguém nem abre a janela', async () => {
  const live = montar();
  live.tiktok.emit('connected', { mode: 'live', roomId: 'A', novaSala: true, primeira: true });
  assert.equal(live.orq.tickDesafio(() => ({ trigger: 'DISCO', anuncio: 'Comenta DISCO!' })), true);
  live.tiktok.emit('disconnected'); // antes de o preparo (IA + voz) terminar
  await escoar();
  assert.deepEqual(live.anunciados, []);
  assert.equal(live.sessao.desafioAtivo, null);

  // De volta ao ar, o próximo desafio não fica bloqueado pelo que foi cancelado
  live.tiktok.emit('connected', { mode: 'live', roomId: 'A', novaSala: false, primeira: false });
  assert.equal(live.orq.tickDesafio(() => ({ trigger: 'DISCO', anuncio: 'Comenta DISCO!' })), true);
  await escoar();
  assert.deepEqual(live.anunciados.map((a) => a.type), ['challenge']);
  live.orq.queue.stop();
});

test('live cai com o puxar papo ou as boas-vindas coletivas em preparo: também não saem', async () => {
  for (const tipo of ['idle', 'coletiva']) {
    const live = montar();
    live.tiktok.emit('connected', { mode: 'live', roomId: 'A', novaSala: true, primeira: true });
    if (tipo === 'idle') {
      live.avancar(60_000);
      assert.equal(live.orq.tickOcioso(), true);
    } else {
      live.orq.enfileirar({ type: 'coletiva', count: 8 }); // como o diretor faz
    }
    live.tiktok.emit('gift', { user: 'Ana', coins: 1, giftName: 'Rosa', valorConhecido: true });
    live.tiktok.emit('disconnected');
    await escoar();
    assert.deepEqual(live.anunciados.map((a) => a.type), ['gift'], `${tipo}: só o agradecimento continua`);
    live.orq.queue.stop();
  }
});

test('desafio vencido ou live caída: o overlay é avisado na hora, sem esperar o próximo ciclo', async () => {
  for (const acabar of [
    (t) => t.emit('comment', { user: 'Ana', text: 'DISCO' }),
    (t) => t.emit('disconnected'),
  ]) {
    const { orq, tiktok, overlay, terminarFala } = montar();
    tiktok.emit('connected', { mode: 'simulator', roomId: 's', novaSala: true, primeira: true });
    orq.tickDesafio(() => ({ trigger: 'DISCO', anuncio: 'Quem mandar DISCO vence!' }));
    await escoar();
    await terminarFala();
    const antes = overlay.configs;
    acabar(tiktok);
    assert.equal(overlay.configs, antes + 1);
  }
});

test('interromper o anúncio do desafio fecha o desafio (ninguém vence o que saiu da tela)', async () => {
  const { orq, tiktok, sessao, anunciados, terminarFala } = montar();
  tiktok.emit('connected', { mode: 'simulator', roomId: 's', novaSala: true, primeira: true });
  orq.tickDesafio(() => ({ trigger: 'DISCO', anuncio: 'Quem mandar DISCO vence!' }));
  await escoar();
  assert.ok(sessao.desafioParaOverlay());
  orq.queue.interromper();
  assert.equal(sessao.desafioParaOverlay(), null);
  await terminarFala();
  tiktok.emit('comment', { user: 'Bia', text: 'DISCO' });
  await escoar();
  assert.ok(!anunciados.some((a) => a.type === 'challenge_win'));
});

test('quem fala em se machucar gera aviso ao operador, mesmo com a IA desligada', async () => {
  const { tiktok } = montar();
  const linhas = [];
  const original = console.log;
  console.log = (...m) => linhas.push(m.join(' '));
  try {
    for (const text of ['quero me matar', 'essa dança vai me matar kkk']) tiktok.emit('comment', { user: 'Ana', text });
  } finally {
    console.log = original;
  }
  assert.equal(linhas.filter((l) => l.includes('188')).length, 1);
});
