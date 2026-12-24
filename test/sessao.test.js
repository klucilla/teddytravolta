// Sessão de uma live (sessao.js): meta, desafio, agradecimentos únicos, contadores e
// troca de sala. Antes esta lógica vivia no index.js e não tinha nenhum teste.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { SessaoLive } from '../src/sessao.js';

// Configuração de teste (independente do .env) e relógio controlado
function nova(extra = {}) {
  let agora = 1_000_000;
  const cfg = {
    meta: { type: 'coins', target: 100, step: 50 },
    welcomeEvery: 3,
    challenge: { windowSec: 60 },
    llm: { enabled: true, comments: true, commentBusyViewers: 20, commentEvery: 4 },
    ...extra,
  };
  const sessao = new SessaoLive({ agora: () => agora, cfg });
  return { sessao, avancar: (ms) => (agora += ms) };
}

test('meta: anuncia ao bater e pula para a próxima acima do acumulado', () => {
  const { sessao } = nova();
  assert.equal(sessao.somarMeta(60), null);
  assert.deepEqual(sessao.somarMeta(260), { alvo: 100, valor: 320 });
  assert.equal(sessao.metaAlvo, 350); // 100 -> 150 -> 200 -> ... -> 350 (> 320)
  assert.equal(sessao.progressoMeta().label, '🪙 Meta de coins da live: 320/350');
});

test('meta desligada ou valor inválido não mexem em nada', () => {
  const { sessao } = nova({ meta: { type: 'off', target: 5, step: 5 } });
  assert.equal(sessao.somarMeta(999), null);
  assert.equal(sessao.progressoMeta(), null);
  const { sessao: s2 } = nova();
  for (const v of [0, -5, 1.5, Infinity, NaN]) assert.equal(s2.somarMeta(v), null);
  assert.equal(s2.metaAtual, 0);
});

test('follow: uma vez por pessoa na live; share: de novo depois de 10 min', () => {
  const { sessao, avancar } = nova();
  assert.equal(sessao.primeiraVez('follow', { id: 'ana' }), true);
  assert.equal(sessao.primeiraVez('follow', { id: 'ana' }), false);
  avancar(24 * 3600 * 1000);
  assert.equal(sessao.primeiraVez('follow', { id: 'ana' }), false, 'na mesma live, nunca de novo');

  assert.equal(sessao.primeiraVez('share', { id: 'bia' }), true);
  avancar(9 * 60 * 1000);
  assert.equal(sessao.primeiraVez('share', { id: 'bia' }), false);
  avancar(61 * 1000);
  assert.equal(sessao.primeiraVez('share', { id: 'bia' }), true);
  assert.equal(sessao.primeiraVez('follow', {}), true, 'sem id (simulador) sempre vale');
});

test('boas-vindas: 1 a cada N entradas; 0 desliga', () => {
  const { sessao } = nova();
  assert.deepEqual([1, 2, 3, 4, 5, 6].map(() => sessao.deveDarBoasVindas()), [false, false, true, false, false, true]);
  const { sessao: desligada } = nova({ welcomeEvery: 0 });
  assert.equal(desligada.deveDarBoasVindas(), false);
});

test('comentários: público pequeno responde todos; grande, 1 a cada 4; IA desligada, nenhum', () => {
  const { sessao } = nova();
  assert.deepEqual([1, 2, 3].map(() => sessao.deveResponderComentario(10)), [true, true, true]);
  const respostas = Array.from({ length: 8 }, () => sessao.deveResponderComentario(100));
  assert.equal(respostas.filter(Boolean).length, 2);
  const { sessao: semIa } = nova({ llm: { enabled: false, comments: true, commentBusyViewers: 20, commentEvery: 4 } });
  assert.equal(semIa.deveResponderComentario(5), false);
});

test('desafio: só lança em momento tranquilo e com a live no ar', () => {
  const { sessao } = nova();
  assert.equal(sessao.podeLancarDesafio({ liveNoAr: false, filaOcupada: false }), false);
  assert.equal(sessao.podeLancarDesafio({ liveNoAr: true, filaOcupada: true }), false);
  assert.equal(sessao.podeLancarDesafio({ liveNoAr: true, filaOcupada: false }), true);
});

test('desafio: janela abre no anúncio, vence só o gatilho, e expira', () => {
  const { sessao, avancar } = nova();
  sessao.desafioLancado();
  assert.equal(sessao.comentarioVenceDesafio('TEDDY'), false, 'antes do anúncio não vale');
  assert.equal(sessao.podeLancarDesafio({ liveNoAr: true, filaOcupada: false }), false, 'já tem um pendente');

  sessao.desafioAnunciado('TEDDY');
  assert.equal(sessao.comentarioVenceDesafio('boa noite Teddy'), false);
  assert.equal(sessao.desafioParaOverlay().overlaySeconds, 60);
  avancar(30 * 1000);
  assert.equal(sessao.desafioParaOverlay().overlaySeconds, 30, 'overlay recarregado vê o tempo que resta');
  assert.equal(sessao.comentarioVenceDesafio('teddy!!'), true);
  assert.equal(sessao.comentarioVenceDesafio('TEDDY'), false, 'só o primeiro vence');

  sessao.desafioAnunciado('TRAVOLTA');
  avancar(61 * 1000);
  assert.equal(sessao.comentarioVenceDesafio('TRAVOLTA'), false, 'expirou');
  assert.equal(sessao.desafioParaOverlay(), null);
});

test('desafio pendente que nunca foi anunciado não trava os próximos', () => {
  const { sessao, avancar } = nova();
  sessao.desafioLancado();
  avancar(121 * 1000);
  assert.equal(sessao.podeLancarDesafio({ liveNoAr: true, filaOcupada: false }), true);
});

test('live caiu: desafio em andamento é cancelado', () => {
  const { sessao } = nova();
  sessao.desafioAnunciado('TEDDY');
  sessao.desconectou();
  assert.equal(sessao.comentarioVenceDesafio('TEDDY'), false);
});

test('outra sala zera tudo; a mesma sala (ou sem id) mantém', () => {
  const { sessao } = nova();
  assert.equal(sessao.conectou({ roomId: 'A', novaSala: true, primeira: true }), false);
  sessao.somarMeta(60);
  sessao.primeiraVez('follow', { id: 'ana' });

  assert.equal(sessao.conectou({ roomId: 'A', novaSala: false, primeira: false }), false);
  assert.equal(sessao.metaAtual, 60);

  assert.equal(sessao.conectou({ roomId: 'B', novaSala: true, primeira: false }), true);
  assert.equal(sessao.metaAtual, 0);
  assert.equal(sessao.metaAlvo, 100);
  assert.equal(sessao.primeiraVez('follow', { id: 'ana' }), true, 'nova live: agradece de novo');
});

test('lista de agradecidos tem teto de memória (sai o mais antigo)', () => {
  const { sessao } = nova();
  for (let i = 0; i < 50010; i++) sessao.primeiraVez('follow', { id: `p${i}` });
  assert.equal(sessao.agradecidos.follow.size, 50000);
  assert.equal(sessao.agradecidos.follow.has('p0'), false);
  assert.equal(sessao.agradecidos.follow.has('p50009'), true);
});
