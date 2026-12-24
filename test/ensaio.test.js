// Estúdio de ensaio: os roteiros prontos rodam no Teddy de verdade (montagem completa,
// normalização real dos eventos do protocolo), no modo seco e acelerado. Cada roteiro tem
// as próprias verificações; se uma falhar, o ensaio falha.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { config } from '../src/config.js';
import { executarEnsaio, mensagemDoProtocolo } from '../src/ensaio.js';
import { normalizarPresente } from '../src/tiktok.js';

Object.assign(config, {
  overlayPort: 0,
  dadosDir: path.join(os.tmpdir(), `teddy-ensaio-${process.pid}`),
  challenge: { ...config.challenge, everyMin: 0 }, // só o desafio do roteiro
  idlePromptSeconds: 0,
});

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
