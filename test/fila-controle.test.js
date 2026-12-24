// Controle do operador sobre a fila: pausa que não é definitiva (respeita a fala em
// preparo) e interrupção de UMA fala (sem travar as próximas). Critérios combinados na
// revisão do desenho do painel.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { mock, test } from 'node:test';
import { config } from '../src/config.js';
import { controleIA } from '../src/llm.js';
import { stopPlayback } from '../src/player.js';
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

// ---------- item que já saiu da fila mas ainda não começou a falar ----------

// Fila com falas pessoais: cada preparo grava um áudio temporário de verdade (numa pasta de
// teste) e só termina quando o teste manda.
function montarPessoal(opcoes = {}) {
  const antes = config.dadosDir;
  config.dadosDir = fs.mkdtempSync(path.join(os.tmpdir(), 'teddy-fila-'));
  const pasta = path.join(config.dadosDir, 'voz-temporaria');
  fs.mkdirSync(pasta);
  const tocados = [];
  const terminos = [];
  const preparos = [];
  const falas = [];
  const fila = new ThankQueue({
    onDone: (a) => terminos.push(a.nome),
    ...opcoes,
    _preparar: async (ev) => {
      await new Promise((r) => preparos.push(r));
      if (ev.quebra) throw new Error('preparo quebrado');
      const arq = path.join(pasta, `${ev.user}.mp3`);
      fs.writeFileSync(arq, 'voz falsa');
      return { announcement: { type: ev.type, nome: ev.user, phrase: ev.user, privado: true }, audioFiles: [arq], duracoes: [1] };
    },
    _tocar: (a) => {
      tocados.push(a.nome);
      return new Promise((r) => falas.push(r));
    },
  });
  return {
    fila,
    tocados,
    terminos,
    noDisco: () => fs.readdirSync(pasta),
    prepararUm: async () => (preparos.shift()(), await escoar()),
    terminarFala: async () => (falas.shift()(), await escoar()),
    fechar: async () => {
      fila.stop();
      for (const r of [...preparos, ...falas]) r();
      // As remoções de arquivo são assíncronas: espera antes de tirar a pasta
      await new Promise((r) => setTimeout(r, 30));
      fs.rmSync(config.dadosDir, { recursive: true, force: true });
      config.dadosDir = antes;
    },
  };
}
const daAna = (ev) => ev.user === 'Ana';
const apagou = async (noDisco) => {
  for (let i = 0; i < 100 && noDisco().length > 0; i++) await new Promise((r) => setTimeout(r, 5));
  return noDisco();
};

test('descartar() alcança o item em preparo: não é falado, o áudio some e a fila segue', async () => {
  const t = montarPessoal();
  try {
    t.fila.push({ type: 'retorno', user: 'Ana' });
    t.fila.push({ type: 'retorno', user: 'Bia' });
    await escoar();
    assert.equal(t.fila.estado, 'preparando');
    assert.equal(t.fila.descartar(daAna), 1, 'conta o que estava em preparo');
    assert.equal(t.fila.descartar(daAna), 0, 'e só uma vez');
    await t.prepararUm(); // a voz da Ana fica pronta depois do pedido
    await t.prepararUm(); // Bia
    assert.deepEqual(t.tocados, ['Bia']);
    await t.terminarFala();
    assert.deepEqual(await apagou(t.noDisco), [], 'nenhum áudio pessoal no disco');
    assert.deepEqual(t.terminos, ['Bia']);
  } finally {
    await t.fechar();
  }
});

test('descartar() alcança a fala pronta que espera a retomada da pausa', async () => {
  const t = montarPessoal();
  try {
    t.fila.push({ type: 'retorno', user: 'Ana' });
    await escoar();
    t.fila.pausar();
    await t.prepararUm();
    assert.deepEqual(t.noDisco(), ['Ana.mp3']);
    assert.equal(t.fila.descartar(daAna), 1);
    assert.deepEqual(await apagou(t.noDisco), [], 'o áudio some já, sem esperar a retomada');
    t.fila.retomar();
    await escoar();
    assert.deepEqual(t.tocados, []);
    assert.equal(t.fila.busy, false, 'a fila não ficou presa');
  } finally {
    await t.fechar();
  }
});

test('stop() no meio do preparo, ou com o próximo já adiantado, não deixa áudio pessoal no disco', async () => {
  const t = montarPessoal();
  try {
    t.fila.push({ type: 'retorno', user: 'Ana' });
    await escoar();
    await t.prepararUm(); // Ana falando
    t.fila.push({ type: 'retorno', user: 'Bia' });
    await t.prepararUm(); // Bia adiantada, pronta
    assert.deepEqual(t.noDisco().sort(), ['Ana.mp3', 'Bia.mp3']);
    t.fila.stop();
    await t.terminarFala();
    assert.deepEqual(await apagou(t.noDisco), []);
  } finally {
    await t.fechar();
  }
  const u = montarPessoal();
  try {
    u.fila.push({ type: 'retorno', user: 'Caio' });
    await escoar();
    u.fila.stop();
    await u.prepararUm();
    assert.deepEqual(await apagou(u.noDisco), []);
    assert.deepEqual(u.tocados, []);
  } finally {
    await u.fechar();
  }
});

test('erro ao mostrar o anúncio (overlay/OBS): a voz sai mesmo assim e a fila não fica presa', async () => {
  const t = montarPessoal({
    onAnnounce: () => {
      throw new Error('overlay quebrado');
    },
  });
  try {
    t.fila.push({ type: 'retorno', user: 'Ana' });
    await escoar();
    await t.prepararUm();
    assert.deepEqual(t.tocados, ['Ana']);
    await t.terminarFala();
    assert.equal(t.fila.estado, 'ociosa', 'antes ficava "reproduzindo" para sempre');
    assert.deepEqual(t.terminos, ['Ana']);
    assert.deepEqual(await apagou(t.noDisco), []);
  } finally {
    await t.fechar();
  }
});

test('pausa longa: a fala que ficou pronta e venceu esperando não sai atrasada', async () => {
  mock.timers.enable({ apis: ['Date'], now: 1_766_246_400_000 });
  const t = montarPessoal();
  try {
    t.fila.push({ type: 'join', user: 'Ana' }); // boas-vindas valem 30 s
    t.fila.push({ type: 'gift', user: 'Bia', coins: 1 }); // presente não vence
    await escoar();
    t.fila.pausar();
    await t.prepararUm();
    mock.timers.tick(10 * 60 * 1000);
    t.fila.retomar();
    await escoar();
    await t.prepararUm();
    assert.deepEqual(t.tocados, ['Bia']);
    await t.terminarFala();
    assert.deepEqual(await apagou(t.noDisco), []);
  } finally {
    mock.timers.reset();
    await t.fechar();
  }
});

test('o nome de uma fala pessoal não vai para o log (nem ao interromper, nem num erro)', async () => {
  const linhas = [];
  const espiao = mock.method(console, 'log', (...a) => linhas.push(a.join(' ')));
  const t = montarPessoal();
  try {
    t.fila.push({ type: 'retorno', user: 'Ana' });
    await escoar();
    await t.prepararUm();
    t.fila.interromper(t.fila.apresentacao.id);
    await t.terminarFala();
    t.fila.push({ type: 'retorno', user: 'Ana', quebra: true });
    await escoar();
    await t.prepararUm();
  } finally {
    espiao.mock.restore();
    await t.fechar();
  }
  assert.ok(linhas.some((l) => l.includes('interrompida')) && linhas.some((l) => l.includes('preparo quebrado')));
  assert.deepEqual(linhas.filter((l) => l.includes('Ana')), []);
});

// Fica por último: depois do stopPlayback() o player recusa tudo neste processo, na hora e
// sem som (é o jeito de fazer a reprodução falhar sem tocar nada).
test('áudio que não toca: o aviso no log também não cita o nome da fala pessoal', async () => {
  stopPlayback();
  const linhas = [];
  const espiao = mock.method(console, 'log', (...a) => linhas.push(a.join(' ')));
  const fila = new ThankQueue({
    _preparar: async (ev) => ({
      announcement: { type: ev.type, nome: ev.user, privado: ev.type === 'retorno' },
      audioFiles: ['voz-falsa.mp3'],
      duracoes: [1],
    }),
  });
  try {
    fila.push({ type: 'retorno', user: 'Ana' });
    fila.push({ type: 'follow', user: 'Bia' });
    for (let i = 0; i < 200 && fila.busy; i++) await new Promise((r) => setTimeout(r, 5));
  } finally {
    espiao.mock.restore();
    fila.stop();
  }
  const avisos = linhas.filter((l) => l.includes('áudio não tocou'));
  assert.equal(avisos.length, 2);
  assert.ok(avisos.some((l) => l.includes('Bia')), 'nas falas comuns o nome ajuda a achar o problema');
  assert.deepEqual(linhas.filter((l) => l.includes('Ana')), []);
});

test('cancelar o que está pendente não apaga o áudio da fala que está no ar', async () => {
  const dadosAntes = config.dadosDir;
  config.dadosDir = fs.mkdtempSync(path.join(os.tmpdir(), 'teddy-fila-'));
  const dir = path.join(config.dadosDir, 'voz-temporaria');
  fs.mkdirSync(dir);
  const audio = path.join(dir, 'fala.mp3');
  fs.writeFileSync(audio, 'x');
  let terminar;
  const fila = new ThankQueue({
    _preparar: async (ev) => ({ announcement: { type: ev.type, privado: true, phrase: 'oi' }, audioFiles: [audio], duracoes: [1] }),
    _tocar: () => new Promise((r) => (terminar = r)),
  });
  try {
    fila.push({ type: 'retorno', user: 'Ana' });
    await escoar();
    assert.ok(fila.apresentacao);
    assert.equal(fila.descartar(() => true), 0, 'a fala no ar é assunto do interromper()');
    await new Promise((r) => setTimeout(r, 50));
    assert.ok(fs.existsSync(audio), 'o arquivo continua lá enquanto toca');
    terminar();
    for (let i = 0; i < 100 && fs.existsSync(audio); i++) await new Promise((r) => setTimeout(r, 10));
    assert.ok(!fs.existsSync(audio), 'e some no fim');
  } finally {
    fila.stop();
    fs.rmSync(config.dadosDir, { recursive: true, force: true });
    config.dadosDir = dadosAntes;
  }
});
