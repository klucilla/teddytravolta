// Cenários de regressão de ponta a ponta: eventos -> sessão -> fila -> anúncio, com a voz
// e o OBS trocados por versões em memória. Cada cenário reproduz um problema que a
// auditoria encontrou; se ele voltar, o cenário quebra.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ThankQueue } from '../src/queue.js';
import { SessaoLive } from '../src/sessao.js';

const escoar = async () => {
  for (let i = 0; i < 50; i++) await new Promise((r) => setImmediate(r));
};

// Uma "live" em memória: sessão + fila, anúncios registrados em ordem, voz controlada.
function montarLive(cfgExtra = {}) {
  const cfg = {
    meta: { type: 'coins', target: 1000, step: 1000 },
    welcomeEvery: 2,
    challenge: { windowSec: 60 },
    llm: { enabled: false, comments: false, commentBusyViewers: 20, commentEvery: 4 },
    ...cfgExtra,
  };
  const sessao = new SessaoLive({ cfg });
  const anunciados = [];
  const pendentes = [];
  const fila = new ThankQueue({
    _preparar: async (ev) => ({
      announcement: { type: ev.type, nome: ev.user, phrase: ev.type, coins: ev.coins, trigger: ev.trigger },
      audioFiles: [],
      duracoes: [],
    }),
    _tocar: (a) => {
      anunciados.push(a);
      return new Promise((resolve) => pendentes.push(resolve));
    },
    onAnnounce: (a) => {
      if (a.type === 'challenge') sessao.desafioAnunciado(a.trigger);
    },
  });
  const presente = (user, coins) => {
    fila.push({ type: 'gift', user, coins, giftName: 'x' });
    const batida = sessao.somarMeta(coins);
    if (batida) fila.push({ type: 'meta', alvo: batida.alvo, value: batida.valor });
  };
  // Termina a fala atual e deixa a próxima começar
  const terminarFala = async () => {
    pendentes.shift()?.();
    await escoar();
  };
  return { sessao, fila, anunciados, presente, terminarFala };
}

test('cenário A01: 51 rosas e depois uma Galáxia — a Galáxia e a meta são anunciadas logo', async () => {
  const live = montarLive();
  for (let i = 0; i < 51; i++) live.presente(`rosa${i}`, 1);
  await escoar();
  live.presente('Bia', 1000); // bate a meta de 1000 coins
  await live.terminarFala(); // termina a 1ª rosa (que já estava tocando)
  assert.equal(live.anunciados[1].nome, 'Bia', 'a Galáxia passa na frente das 50 rosas');
  await live.terminarFala();
  assert.equal(live.anunciados[2].type, 'meta', 'o card da meta vem logo depois');
  live.fila.stop();
});

test('cenário: rajada de 200 rosas não estoura a fila e nada importante se perde', async () => {
  const live = montarLive({ meta: { type: 'off', target: 5, step: 5 } });
  for (let i = 0; i < 200; i++) live.presente(`r${i}`, 1);
  live.fila.push({ type: 'challenge_win', user: 'Campeã' });
  await escoar();
  assert.ok(live.fila.size <= 50, `fila com ${live.fila.size} itens`);
  await live.terminarFala();
  assert.equal(live.anunciados[1].nome, 'Campeã');
  live.fila.stop();
});

test('cenário: desafio lançado, anunciado e vencido de ponta a ponta', async () => {
  const live = montarLive();
  assert.equal(live.sessao.podeLancarDesafio({ liveNoAr: true, filaOcupada: false }), true);
  live.sessao.desafioLancado();
  live.fila.push({ type: 'challenge', trigger: 'TEDDY' });
  await escoar(); // anúncio começa: a janela abre agora
  assert.equal(live.sessao.comentarioVenceDesafio('oi TEDDY'), false);
  assert.equal(live.sessao.comentarioVenceDesafio('TEDDY!'), true);
  live.fila.push({ type: 'challenge_win', user: 'Luna' });
  await live.terminarFala();
  assert.equal(live.anunciados.at(-1).nome, 'Luna');
  live.fila.stop();
});

test('cenário: troca de live no meio do programa não herda meta nem agradecimentos', () => {
  const live = montarLive({ meta: { type: 'followers', target: 3, step: 3 } });
  live.sessao.conectou({ roomId: 'ontem', novaSala: true, primeira: true });
  for (const id of ['a', 'b']) {
    if (live.sessao.primeiraVez('follow', { id })) live.sessao.somarMeta(1);
  }
  live.sessao.conectou({ roomId: 'hoje', novaSala: true, primeira: false });
  assert.equal(live.sessao.metaAtual, 0);
  assert.equal(live.sessao.primeiraVez('follow', { id: 'a' }), true);
  live.fila.stop();
});

test('cenário de longa duração: 8 horas de eventos não fazem a memória crescer sem limite', async () => {
  let agora = 0;
  const sessao = new SessaoLive({
    agora: () => agora,
    cfg: {
      meta: { type: 'followers', target: 5, step: 5 },
      welcomeEvery: 10,
      challenge: { windowSec: 60 },
      llm: { enabled: false, comments: false, commentBusyViewers: 20, commentEvery: 4 },
    },
  });
  // 8 h, um evento a cada 100 ms (288 mil eventos), muita gente nova compartilhando
  for (let i = 0; i < 288000; i++) {
    agora += 100;
    sessao.primeiraVez('share', { id: `s${i}` });
    if (i % 3 === 0) sessao.primeiraVez('follow', { id: `f${i}` });
    sessao.deveDarBoasVindas();
  }
  // shares só guardam a janela de 10 min (≈ 6000 pessoas a 10 por segundo)
  assert.ok(sessao.agradecidos.share.size <= 6100, `shares guardados: ${sessao.agradecidos.share.size}`);
  assert.ok(sessao.agradecidos.follow.size <= 50000, `follows guardados: ${sessao.agradecidos.follow.size}`);
  assert.ok(Number.isSafeInteger(sessao.metaAlvo));
});
