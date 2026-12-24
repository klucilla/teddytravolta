// Arquivo próprio: o encerramento do player é estado do módulo e não volta atrás.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { play, stopPlayback } from '../src/player.js';

test('depois do encerramento nada mais toca (nem o player de reserva)', async () => {
  stopPlayback();
  const r = await play('arquivo-que-nao-existe.mp3', { maxSeconds: 1 });
  assert.equal(r.ok, false);
  assert.equal(r.motivo, 'encerrando');
});
