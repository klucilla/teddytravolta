// Estúdio de ensaio: os roteiros prontos rodam no Teddy de verdade (montagem completa,
// normalização real dos eventos do protocolo), no modo seco e acelerado. Cada roteiro tem
// as próprias verificações; se uma falhar, o ensaio falha.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { config } from '../src/config.js';
import * as ensaio from '../src/ensaio.js';
import { normalizarPresente } from '../src/tiktok.js';

Object.assign(config, {
  overlayPort: 0,
  dadosDir: path.join(os.tmpdir(), `teddy-ensaio-${process.pid}`),
  challenge: { ...config.challenge, everyMin: 0 }, // só o desafio do roteiro
  idlePromptSeconds: 0,
});

const { executarEnsaio, mensagemDoProtocolo } = ensaio;

const roteiro = (nome) => JSON.parse(fs.readFileSync(path.resolve('ensaios', `${nome}.json`), 'utf8'));

test('o passo "presente" do roteiro vira a mensagem real do protocolo', () => {
  const [evento, msg] = mensagemDoProtocolo({ tipo: 'presente', quem: 'Ana', presente: 'Leão', coins: 500 });
  assert.equal(evento, 'gift');
  assert.deepEqual(
    { ...normalizarPresente(msg), id: undefined },
    { user: 'Ana', id: undefined, idNum: null, giftName: 'Leão', coins: 500, repeatCount: 1, valorConhecido: true }
  );
});

for (const nome of ['desafio', 'rajada', 'abertura', 'falhas']) {
  test(`ensaio "${nome}" passa nas próprias verificações`, { timeout: 120000 }, async () => {
    const r = await executarEnsaio(roteiro(nome), { seco: true, velocidade: 20, salvar: false });
    assert.ok(r.ok, r.texto);
  });
}

test('máquina lenta: os comentários do roteiro esperam o anúncio do desafio', { timeout: 60000 }, async () => {
  // A 1000x, o tempo que o Teddy leva para iniciar já passa da hora de todos os passos
  const r = await executarEnsaio(roteiro('desafio'), { seco: true, velocidade: 1000, salvar: false });
  assert.ok(r.ok, r.texto);
});

test('linha de comando: o número de --velocidade não é confundido com o roteiro', () => {
  const lido = ensaio.lerArgumentos(['--velocidade', '2', 'ensaios/abertura.json', '--mudo']);
  assert.deepEqual(lido, { arquivo: 'ensaios/abertura.json', opcoes: { mudo: true, semObs: false, seco: false, velocidade: 2 } });
  assert.equal(ensaio.lerArgumentos(['ensaios/rajada.json', '--velocidade', '3']).opcoes.velocidade, 3);
  assert.equal(ensaio.lerArgumentos(['--seco']).arquivo, undefined);
});

test('se o Teddy não consegue subir (porta ocupada), o ensaio devolve a configuração como estava', async () => {
  const ocupada = http.createServer().listen(0, '127.0.0.1');
  await new Promise((r) => ocupada.once('listening', r));
  const antes = { simulator: config.simulator, audioMudo: config.audioMudo, overlayPort: config.overlayPort };
  Object.assign(config, { simulator: true, audioMudo: false, overlayPort: ocupada.address().port });
  try {
    await assert.rejects(executarEnsaio({ nome: 'porta', eventos: [] }, { seco: true, salvar: false }), /EADDRINUSE/);
    assert.equal(config.simulator, true);
    assert.equal(config.audioMudo, false);
  } finally {
    Object.assign(config, antes);
    ocupada.close();
  }
});

test('passo "ocioso" faz o Teddy puxar papo na hora marcada, e só o roteiro dita o ritmo', async () => {
  const antes = { idle: config.idlePromptSeconds, challenge: config.challenge };
  Object.assign(config, { idlePromptSeconds: 40, challenge: { ...config.challenge, everyMin: 6 } });
  try {
    const r = await executarEnsaio(
      { nome: 'ocioso', eventos: [{ t: 1, tipo: 'ocioso' }], esperado: { anuncia: ['idle'] } },
      { seco: true, velocidade: 20, salvar: false }
    );
    assert.ok(r.ok, r.texto);
    assert.equal(config.idlePromptSeconds, 40, 'configuração devolvida');
    assert.equal(config.challenge.everyMin, 6);
  } finally {
    Object.assign(config, { idlePromptSeconds: antes.idle, challenge: antes.challenge });
  }
});
