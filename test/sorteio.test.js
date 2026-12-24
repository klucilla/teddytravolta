// Sorteio sem repetição e as frases que dependem dele.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildAnnouncement } from '../src/frases.js';
import { sortear } from '../src/sorteio.js';

test('todos os itens saem antes de algum voltar, e nunca o mesmo duas vezes seguidas', () => {
  const lista = ['a', 'b', 'c', 'd'];
  let anterior;
  for (let rodada = 0; rodada < 50; rodada++) {
    const saidos = lista.map(() => {
      const x = sortear(lista);
      assert.notEqual(x, anterior, 'repetiu em seguida');
      return (anterior = x);
    });
    assert.deepEqual([...saidos].sort(), lista, 'uma rodada passa por todos');
  }
});

test('respeita o que vale agora; com um item só, repete; sem nenhum, undefined', () => {
  const lista = [1, 2, 3];
  for (let i = 0; i < 20; i++) assert.notEqual(sortear(lista, (x) => x !== 2), 2);
  assert.equal(sortear(lista, (x) => x === 2), 2);
  assert.equal(sortear(lista, (x) => x === 2), 2);
  assert.equal(sortear(lista, () => false), undefined);
  assert.equal(sortear([]), undefined);
});

test('marcos seguidos de espectadores não saem com a mesma frase', () => {
  const frases = [10, 20, 30, 40, 50].map((count) => buildAnnouncement({ type: 'milestone', count }).phrase);
  frases.forEach((f, i) => assert.ok(f.includes(String((i + 1) * 10)), `sem o número: ${f}`));
  assert.equal(new Set(frases.map((f) => f.replace(/\d+/, 'N'))).size, 5);
});
