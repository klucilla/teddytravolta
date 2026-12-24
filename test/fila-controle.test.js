// Controle do operador sobre a fila: pausa que não é definitiva (respeita a fala em
// preparo) e interrupção de UMA fala (sem travar as próximas). Critérios combinados na
// revisão do desenho do painel.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { controleIA } from '../src/llm.js';
import { ThankQueue } from '../src/queue.js';

const escoar = async () => {
  for (let i = 0; i < 40; i++) await new Promise((r) => setImmediate(r));
};

function montar({ prepararLento = false } = {}) {
  const tocados = [];
  const terminos = [];
  const liberarPreparo = [];
  const fila = new ThankQueue({
    onDone: (a) => terminos.push(a.nome),
    _preparar: async (ev) => {
      if (prepararLento) await new Promise((r) => liberarPreparo.push(r));
      return { announcement: { type: ev.type, nome: ev.user, phrase: ev.user, geradoPorIA: ev.ia }, audioFiles: [], duracoes: [] };
    },
    _tocar: (a, _f, _d, signal) =>
      new Promise((resolve) => {
        tocados.push(a.nome);
        const t = setTimeout(resolve, 40);
        signal.addEventListener('abort', () => (clearTimeout(t), resolve(undefined)), { once: true });
      }),
  });
  return { fila, tocados, terminos, liberarPreparo };
}

test('pausada: nada novo começa, eventos continuam entrando, retomar continua de onde parou', async () => {
  const { fila, tocados } = montar();
  fila.pausar();
  assert.equal(fila.estado, 'pausada');
  fila.push({ type: 'follow', user: 'A' });
  fila.push({ type: 'follow', user: 'B' });
  await escoar();
  assert.deepEqual(tocados, []);
  assert.equal(fila.size, 2);
  fila.retomar();
  await new Promise((r) => setTimeout(r, 150));
  assert.deepEqual(tocados, ['A', 'B']);
  fila.stop();
});

test('pausar durante o preparo: o anúncio pronto espera a retomada (não sai nem se perde)', async () => {
  const { fila, tocados, liberarPreparo } = montar({ prepararLento: true });
  fila.push({ type: 'follow', user: 'Ana' });
  await escoar();
  assert.equal(fila.estado, 'preparando');
  fila.pausar();
  liberarPreparo.shift()(); // o preparo (IA + voz) termina com a fila pausada
  await escoar();
  assert.deepEqual(tocados, [], 'não começa a falar pausado');
  fila.retomar();
  await escoar();
  assert.deepEqual(tocados, ['Ana']);
  fila.stop();
});

test('interromper: corta só a fala atual, onDone uma vez, a próxima toca normalmente', async () => {
  const { fila, tocados, terminos } = montar();
  fila.push({ type: 'follow', user: 'A' });
  fila.push({ type: 'follow', user: 'B' });
  await escoar();
  const id = fila.apresentacao.id;
  assert.equal(fila.interromper(id), true);
  await new Promise((r) => setTimeout(r, 120));
  assert.deepEqual(tocados, ['A', 'B']);
  assert.deepEqual(terminos, ['A', 'B'], 'onDone uma vez por anúncio');
  assert.equal(fila.interromper(id), false, 'id antigo não interrompe nada');
  fila.stop();
});

test('IA silenciada depois do preparo: resposta ao chat já pronta não sai', async () => {
  const { fila, tocados } = montar();
  fila.pausar();
  fila.push({ type: 'comment', user: 'Fã', ia: true });
  fila.push({ type: 'follow', user: 'Gil' });
  controleIA.silenciada = true;
  try {
    fila.retomar();
    await new Promise((r) => setTimeout(r, 150));
    assert.deepEqual(tocados, ['Gil']);
  } finally {
    controleIA.silenciada = false;
    fila.stop();
  }
});

test('interromper pelo caminho real (play com sinal, modo mudo): corta já e não toca o 2º arquivo', async () => {
  const { config } = await import('../src/config.js');
  const antes = config.audioMudo;
  config.audioMudo = true;
  const terminos = [];
  const anunciados = [];
  const interrompidos = [];
  const fila = new ThankQueue({
    onAnnounce: (a) => anunciados.push(a.nome),
    onDone: (a) => terminos.push(a.nome),
    onInterrompido: (a) => interrompidos.push(a.nome),
    // Sem _tocar: passa pelo #apresentar real, que chama play({ signal }) arquivo a arquivo
    _preparar: async (ev) => ({
      announcement: { type: ev.type, nome: ev.user, phrase: ev.user },
      audioFiles: ['vinheta-falsa.mp3', 'frase-falsa.mp3'],
      duracoes: [5, 5],
    }),
  });
  try {
    fila.push({ type: 'follow', user: 'Ana' });
    await escoar();
    assert.ok(fila.apresentacao, 'começou a falar');
    const t0 = Date.now();
    fila.interromper(fila.apresentacao.id);
    while (fila.apresentacao && Date.now() - t0 < 3000) await new Promise((r) => setTimeout(r, 10));
    assert.ok(Date.now() - t0 < 1000, `demorou ${Date.now() - t0}ms para cortar`);
    assert.deepEqual(terminos, ['Ana'], 'onDone uma vez');
    assert.deepEqual(interrompidos, ['Ana'], 'avisou para tirar o card e a cena do ar');
  } finally {
    config.audioMudo = antes;
    fila.stop();
  }
});
