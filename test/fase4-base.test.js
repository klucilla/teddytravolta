// Fase 4, base: com todas as funcionalidades extras desligadas, o Teddy é exatamente o de
// antes — nenhuma porta nova, nenhuma pasta ou arquivo criado. E o ponto de escuta de
// eventos (que as extras usam) entrega o que acontece na live.
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import * as proto from 'tiktok-live-proto/v3';
import { config } from '../src/config.js';
import { iniciarTeddy } from '../src/teddy.js';

const portaAberta = (porta) =>
  new Promise((resolve) => {
    const s = net.connect(porta, '127.0.0.1');
    s.on('connect', () => {
      s.destroy();
      resolve(true);
    });
    s.on('error', () => resolve(false));
  });

// Barra (e anota) qualquer conexão que não seja a sondagem da porta do painel: este teste já
// mandou uma frase para o serviço de voz externo sem ninguém perceber, porque passava igual.
function barrarRede(portaLiberada) {
  const original = net.Socket.prototype.connect;
  const tentativas = [];
  net.Socket.prototype.connect = function (...args) {
    const alvo = Array.isArray(args[0]) ? args[0][0] : args[0];
    if (Number(alvo?.port ?? alvo) === portaLiberada) return original.apply(this, args);
    tentativas.push(`${alvo?.host ?? 'local'}:${alvo?.port ?? alvo}`);
    process.nextTick(() => this.destroy(new Error('rede barrada no teste')));
    return this;
  };
  return { tentativas, soltar: () => (net.Socket.prototype.connect = original) };
}

test('extras desligadas: sem porta do painel, sem pasta de dados; eventos chegam ao ponto de escuta', async () => {
  const dados = path.join(os.tmpdir(), `teddy-teste-${process.pid}-${Date.now()}`);
  Object.assign(config, { simulator: false, tiktokUsername: 'ensaio', overlayPort: 0, dadosDir: dados });
  Object.assign(config.painel, { enabled: false, port: 39871 });
  assert.equal(config.memoria.enabled || config.diretor.enabled || config.cortes.enabled, false);

  const rede = barrarRede(39871);
  const preparados = [];
  let conexao;
  const teddy = await iniciarTeddy({
    semObs: true,
    aquecer: false,
    // Preparo falso: o de verdade pede a frase à IA e a voz ao Edge TTS
    opcoesFila: { _preparar: async (ev) => (preparados.push(ev.type), null) },
    criarConexao: () => {
      conexao = new EventEmitter();
      conexao.connect = async () => ({ roomId: 'sala-teste' });
      conexao.disconnect = async () => {};
      return conexao;
    },
  });
  try {
    assert.equal(fs.existsSync(dados), false, 'nenhuma pasta de dados criada');
    assert.equal(await portaAberta(39871), false, 'nenhum painel escutando');

    const recebidos = [];
    teddy.orq.eventos.on('evento', (e) => recebidos.push(e.tipo));
    const presente = proto.WebcastGiftMessage.decode(new Uint8Array(0));
    // Nome único: com um nome fixo, a frase podia estar no cache de voz e esconder a chamada
    const nome = `Ana ${Array.from({ length: 12 }, () => 'abcdefghij'[Math.floor(Math.random() * 10)]).join('')}`;
    presente.user = { ...proto.User.decode(new Uint8Array(0)), nickname: nome, id: '1' };
    presente.gift = { ...proto.Gift.decode(new Uint8Array(0)), name: 'Rosa', diamondCount: 1, type: 2 };
    conexao.emit('gift', presente);
    assert.deepEqual(recebidos, ['gift']);

    for (let i = 0; i < 300 && teddy.orq.queue.busy; i++) await new Promise((r) => setTimeout(r, 10));
    assert.deepEqual(preparados, ['gift'], 'o presente passou pela fila');
    assert.deepEqual(rede.tentativas, [], 'o teste não pode usar a rede (IA, voz ou TikTok)');
  } finally {
    await teddy.parar();
    rede.soltar();
  }
});
