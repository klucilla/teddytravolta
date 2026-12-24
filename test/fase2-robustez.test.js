// Fase 2 da auditoria (v1.2.0): robustez. Sem TikTok, OBS, áudio nem rede de verdade.
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { mock, test } from 'node:test';
import { MsEdgeTTS } from 'msedge-tts';
import * as proto from 'tiktok-live-proto/v3';
import { WebSocket } from 'ws';
import { config, log, paraLog } from '../src/config.js';
import { OverlayServer, tokenValido } from '../src/overlay-server.js';
import { ThankQueue, buildAnnouncement, nomeDoPresente } from '../src/queue.js';
import { TikTokSource, idDe, motivoIncompleto } from '../src/tiktok.js';
import { FRASES_RESERVA, audioDeReserva, cacheFileFor, disjuntorTts, sanitizeName, sintetizarTemporario, synthesize, ttsEmPausa } from '../src/tts.js';

const vazio = (tipo) => proto[tipo].decode(new Uint8Array(0));

const escoar = async () => {
  for (let i = 0; i < 30; i++) await new Promise((r) => setImmediate(r));
};

// Conexão falsa configurável: cada connect() usa o próximo passo do roteiro.
// passo = { roomId, falha?: Error, antes?: (conexao) => void, espera?: Promise }
function fabricaFalsa(roteiro) {
  const criadas = [];
  const fabrica = () => {
    const c = new EventEmitter();
    const passo = roteiro[criadas.length];
    c.connect = async () => {
      if (passo.antes) passo.antes(c); // ex.: o lote inicial que a biblioteca emite antes de resolver
      if (passo.espera) await passo.espera;
      if (passo.falha) throw passo.falha;
      return { roomId: passo.roomId };
    };
    c.disconnect = async () => {};
    criadas.push(c);
    return c;
  };
  return { fabrica, criadas };
}

const presente = (msgId, nome = 'Leão', diamantes = 500) => {
  const d = vazio('WebcastGiftMessage');
  d.common = { ...vazio('CommonMessageData'), msgId };
  d.user = { ...vazio('User'), nickname: 'Ana', id: '77' };
  d.gift = { ...vazio('Gift'), name: nome, diamondCount: diamantes, type: 2 };
  d.repeatCount = 1;
  return d;
};

function comLive(fn) {
  return async () => {
    const antes = { simulator: config.simulator, user: config.tiktokUsername, esperar: config.tiktokWaitForLive };
    config.simulator = false;
    config.tiktokUsername = 'teste';
    config.tiktokWaitForLive = true;
    try {
      await fn();
    } finally {
      config.simulator = antes.simulator;
      config.tiktokUsername = antes.user;
      config.tiktokWaitForLive = antes.esperar;
      mock.timers.reset();
    }
  };
}

// ---------- identificação e eventos incompletos (M07, M08) ----------

test('idDe: id "0" não esconde o displayId preenchido', () => {
  assert.equal(idDe({ id: '0', displayId: 'luna_pista' }), 'luna_pista');
  assert.equal(idDe({ id: '123', displayId: 'x' }), '123');
  assert.equal(idDe({ id: '0', displayId: '' }), null);
});

test('evento incompleto é identificado em vez de virar presente/like de 1', () => {
  assert.equal(motivoIncompleto('gift', vazio('WebcastGiftMessage')), 'presente sem remetente nem dados');
  assert.equal(motivoIncompleto('gift', presente('1')), null);
  assert.equal(motivoIncompleto('chat', vazio('WebcastChatMessage')), 'comentário sem texto');
  assert.equal(motivoIncompleto('like', vazio('WebcastLikeMessage')), 'like sem quantidade');
  assert.equal(motivoIncompleto('follow', vazio('WebcastSocialMessage')), 'sem dados de quem fez');
  assert.equal(motivoIncompleto('roomUser', vazio('WebcastRoomUserSeqMessage')), 'sem contagem de espectadores');
});

test('presente vazio do protocolo não chega à fila', comLive(async () => {
  const { fabrica, criadas } = fabricaFalsa([{ roomId: 'A' }]);
  const fonte = new TikTokSource({ criarConexao: fabrica });
  const recebidos = [];
  fonte.on('gift', (g) => recebidos.push(g));
  await fonte.start();
  criadas[0].emit('gift', vazio('WebcastGiftMessage'));
  criadas[0].emit('gift', presente('9'));
  assert.equal(recebidos.length, 1);
  fonte.stop();
}));

test('presente só com remetente e código (sem dados) ainda é agradecido, sem somar valor', comLive(async () => {
  const { fabrica, criadas } = fabricaFalsa([{ roomId: 'A' }]);
  const fonte = new TikTokSource({ criarConexao: fabrica });
  const recebidos = [];
  fonte.on('gift', (g) => recebidos.push(g));
  await fonte.start();
  const d = vazio('WebcastGiftMessage');
  d.user = { ...vazio('User'), nickname: 'Bia', id: '88' };
  d.giftId = '5655';
  criadas[0].emit('gift', d);
  assert.equal(recebidos.length, 1);
  assert.equal(recebidos[0].giftName, 'presente');
  assert.equal(recebidos[0].coins, 0);
  assert.equal(recebidos[0].valorConhecido, false);
  fonte.stop();
}));

// ---------- sessão por sala e lote inicial (A04) ----------

test('lote inicial chega DEPOIS do "connected" (e cai na sessão certa)', comLive(async () => {
  const { fabrica } = fabricaFalsa([{ roomId: 'A', antes: (c) => c.emit('gift', presente('100')) }]);
  const fonte = new TikTokSource({ criarConexao: fabrica });
  const ordem = [];
  fonte.on('connected', () => ordem.push('connected'));
  fonte.on('gift', () => ordem.push('gift'));
  await fonte.start();
  assert.deepEqual(ordem, ['connected', 'gift']);
  fonte.stop();
}));

test('reconectar na mesma sala mantém o estado; outra sala é uma live nova', comLive(async () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  const { fabrica, criadas } = fabricaFalsa([{ roomId: 'A' }, { roomId: 'A' }, { roomId: 'B' }]);
  const fonte = new TikTokSource({ criarConexao: fabrica });
  const conexoes = [];
  fonte.on('connected', (info) => conexoes.push(info));
  await fonte.start();
  fonte.lastMilestone = 30;

  criadas[0].emit('disconnected');
  mock.timers.tick(10000);
  await escoar();
  assert.equal(conexoes[1].novaSala, false);
  assert.equal(fonte.lastMilestone, 30, 'mesma sala: marco mantido');

  criadas[1].emit('disconnected');
  mock.timers.tick(10000);
  await escoar();
  assert.equal(conexoes[2].novaSala, true);
  assert.equal(conexoes[2].primeira, false);
  assert.equal(fonte.lastMilestone, 0, 'outra sala: marco zerado');
  fonte.stop();
}));

test('reconexão sem identificação da sala não zera a live em andamento', comLive(async () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  const { fabrica, criadas } = fabricaFalsa([{ roomId: 'A' }, { roomId: undefined }, { roomId: 'A' }]);
  const fonte = new TikTokSource({ criarConexao: fabrica });
  const conexoes = [];
  fonte.on('connected', (info) => conexoes.push(info));
  await fonte.start();
  fonte.lastMilestone = 40;
  for (const c of [0, 1]) {
    criadas[c].emit('disconnected');
    mock.timers.tick(10000);
    await escoar();
  }
  assert.deepEqual(conexoes.map((c) => c.novaSala), [true, false, false]);
  assert.equal(fonte.lastMilestone, 40);
  fonte.stop();
}));

// ---------- reconexão e espera pela live (M05, M06) ----------

test('conexão que termina depois do stop() não "ressuscita" o bot', comLive(async () => {
  let liberar;
  const espera = new Promise((r) => (liberar = r));
  const { fabrica } = fabricaFalsa([{ roomId: 'A', espera }]);
  const fonte = new TikTokSource({ criarConexao: fabrica });
  let conectou = false;
  fonte.on('connected', () => (conectou = true));
  const inicio = fonte.start();
  await escoar();
  fonte.stop();
  liberar();
  await inicio;
  assert.equal(conectou, false);
}));

test('live ainda fechada: o programa espera e conecta quando ela abre', comLive(async () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  // Como a biblioteca real: classe própria, mas name = 'Error'
  class UserOfflineError extends Error {}
  const offline = new UserOfflineError("The requested user isn't online :(");
  const { fabrica } = fabricaFalsa([{ falha: offline }, { falha: offline }, { roomId: 'A' }]);
  const fonte = new TikTokSource({ criarConexao: fabrica });
  let conectou = false;
  fonte.on('connected', () => (conectou = true));
  await fonte.start(); // não lança: fica esperando
  for (const t of [10000, 20000]) {
    mock.timers.tick(t);
    await escoar();
  }
  assert.equal(conectou, true);
  fonte.stop();
}));

test('usuário inválido continua sendo erro fatal (esperar não resolve)', comLive(async () => {
  class InvalidUniqueIdError extends Error {} // como na biblioteca: name continua 'Error'
  const invalido = new InvalidUniqueIdError('usuário inválido');
  const { fabrica } = fabricaFalsa([{ falha: invalido }]);
  const fonte = new TikTokSource({ criarConexao: fabrica });
  await assert.rejects(fonte.start(), /inválido/);
  fonte.stop();
}));

test('simulador parado não emite mais nada (B01)', async () => {
  const antes = config.simulator;
  config.simulator = true;
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    const fonte = new TikTokSource();
    const eventos = [];
    for (const t of ['gift', 'comment', 'join', 'follow']) fonte.on(t, () => eventos.push(t));
    await fonte.start();
    fonte.stop();
    mock.timers.tick(60000);
    await escoar();
    assert.deepEqual(eventos, []);
  } finally {
    config.simulator = antes;
    mock.timers.reset();
  }
});

// ---------- voz: disjuntor e falas de reserva (M02) ----------

test('disjuntor do Edge TTS: 2 falhas seguidas pausam a rede; sucesso zera a conta', () => {
  disjuntorTts.reiniciar();
  disjuntorTts.falha();
  disjuntorTts.sucesso();
  disjuntorTts.falha();
  assert.equal(ttsEmPausa(), false, 'falhas não seguidas não pausam');
  disjuntorTts.falha();
  assert.equal(ttsEmPausa(), true);
  assert.throws(() => disjuntorTts.verificar(), /em pausa/);
  disjuntorTts.reiniciar();
  assert.doesNotThrow(() => disjuntorTts.verificar());
});

test('fala de reserva: usa a do cache, sem rede', async () => {
  const frase = FRASES_RESERVA.follow[0];
  const arq = cacheFileFor(frase);
  const criouAgora = !fs.existsSync(arq);
  if (criouAgora) {
    fs.mkdirSync(path.dirname(arq), { recursive: true });
    fs.writeFileSync(arq, 'mp3 falso para o teste');
  }
  try {
    assert.equal(await audioDeReserva('follow'), arq);
    assert.equal(await audioDeReserva('comment'), null); // comentário não tem reserva genérica
  } finally {
    if (criouAgora) fs.unlinkSync(arq);
  }
});

test('duas sínteses da mesma frase ao mesmo tempo viram uma só', async () => {
  const frase = FRASES_RESERVA.join[0];
  const arq = cacheFileFor(frase);
  const criouAgora = !fs.existsSync(arq);
  if (criouAgora) {
    fs.mkdirSync(path.dirname(arq), { recursive: true });
    fs.writeFileSync(arq, 'mp3 falso para o teste');
  }
  try {
    const p1 = synthesize(frase);
    const p2 = synthesize(frase);
    assert.equal(p1, p2, 'a segunda espera a primeira em vez de escrever o mesmo arquivo');
    assert.equal(await p1, arq);
  } finally {
    if (criouAgora) fs.unlinkSync(arq);
  }
});

// ---------- fila: próxima fala preparada enquanto a atual toca (M01) ----------

test('a próxima fala é preparada durante a atual, e a prioridade continua valendo', async () => {
  const linha = [];
  const tocando = [];
  const fila = new ThankQueue({
    _preparar: async (ev) => {
      linha.push(`prepara ${ev.user}`);
      return { announcement: { type: ev.type, nome: ev.user, phrase: ev.user }, audioFiles: [], duracoes: [] };
    },
    _tocar: (a) =>
      new Promise((resolve) => {
        linha.push(`toca ${a.nome}`);
        tocando.push(resolve);
      }),
  });
  fila.push({ type: 'follow', user: 'A' });
  fila.push({ type: 'follow', user: 'B' });
  await escoar();
  // A está tocando (ainda não terminou) e B já foi preparado
  assert.equal(tocando.length, 1, 'A ainda está tocando');
  assert.ok(linha.includes('toca A') && linha.includes('prepara B'));
  assert.equal(linha.includes('toca B'), false);

  // Chega um presentão durante a fala de A: ele passa na frente de B
  fila.push({ type: 'gift', user: 'C', coins: 1000, giftName: 'Galáxia' });
  tocando.shift()();
  await escoar();
  assert.ok(linha.includes('toca C'), 'o presentão toca logo depois de A');
  assert.equal(linha.includes('toca B'), false, 'B espera a vez, mesmo já preparado');
  tocando.shift()();
  await escoar();
  assert.ok(linha.includes('toca B'), 'B continua na fila e usa o preparo adiantado');
  assert.equal(linha.filter((l) => l === 'prepara B').length, 1, 'B não é preparado duas vezes');
  tocando.shift()?.();
  fila.stop();
});

// ---------- moderação de nomes (M10) ----------

test('apelido disfarçado com pontuação é barrado antes da limpeza', () => {
  assert.equal(sanitizeName('p.o.r.r.a'), 'amigo');
  assert.equal(sanitizeName('www.golpe.com'), 'amigo');
  assert.equal(sanitizeName('Luna da Pista'), 'Luna da Pista');
});

test('nome do presente: limpo, curto e moderado', () => {
  assert.equal(nomeDoPresente('Disco Ball 🪩'), 'Disco Ball');
  assert.equal(nomeDoPresente('visite www.golpe.com'), 'presente');
  assert.equal(nomeDoPresente(''), 'presente');
  assert.equal(Array.from(nomeDoPresente('A'.repeat(80))).length, 30);
  assert.equal(buildAnnouncement({ type: 'gift', user: 'Ana', giftName: 'Rosa 🌹', coins: 1 }).giftName, 'Rosa');
});

// ---------- logs (M12) ----------

test('log: caracteres de controle do chat não forjam linhas; texto longo é cortado', () => {
  assert.equal(paraLog('oi\nFALSO [teddy] ok'), 'oi FALSO [teddy] ok');
  assert.equal(Array.from(paraLog('x'.repeat(200))).length, 121); // 120 + reticências
  const original = console.log;
  let saida = '';
  console.log = (...a) => (saida = a.join(' '));
  try {
    log('chat', 'linha1\r\nlinha2');
  } finally {
    console.log = original;
  }
  assert.doesNotMatch(saida, /[\r\n]/);
});

// ---------- overlay: senha opcional e estado ao conectar (M11, B05, B06) ----------

test('overlay: senha opcional na URL do WebSocket', () => {
  assert.equal(tokenValido('/', ''), true); // sem senha configurada
  assert.equal(tokenValido('/?token=abc123', 'abc123'), true);
  assert.equal(tokenValido('/?token=errada', 'abc123'), false);
  assert.equal(tokenValido('/', 'abc123'), false);
});

test('overlay recém-conectado recebe configuração e estado atual na hora', async () => {
  const antes = { porta: config.overlayPort, host: config.overlayHost, token: config.overlayToken };
  Object.assign(config, { overlayPort: 0, overlayHost: '127.0.0.1', overlayToken: '' });
  const servidor = new OverlayServer();
  servidor.definirEstado(() => [{ type: 'meta_progress', current: 3, target: 5, label: 'meta' }]);
  try {
    await servidor.start();
    const { port } = servidor.server.address();
    const recebidas = await new Promise((resolve, reject) => {
      const ws = new WebSocket(`ws://127.0.0.1:${port}/`);
      const msgs = [];
      ws.on('message', (m) => {
        msgs.push(JSON.parse(String(m)));
        if (msgs.length === 2) {
          ws.close();
          resolve(msgs);
        }
      });
      ws.on('error', reject);
      setTimeout(() => reject(new Error('sem mensagens')), 3000);
    });
    assert.equal(recebidas[0].type, 'overlay_config');
    assert.equal(typeof recebidas[0].temVinheta, 'boolean');
    assert.deepEqual(recebidas[1], { type: 'meta_progress', current: 3, target: 5, label: 'meta' });
  } finally {
    servidor.stop();
    Object.assign(config, { overlayPort: antes.porta, overlayHost: antes.host, overlayToken: antes.token });
  }
});

test('voz: conexão que cai no meio da síntese é tentada de novo, até três vezes', async (t) => {
  const dirAntes = config.dadosDir;
  config.dadosDir = fs.mkdtempSync(path.join(os.tmpdir(), 'teddy-voz-'));
  disjuntorTts.reiniciar();
  let falhasRestantes = 2;
  t.mock.method(MsEdgeTTS.prototype, 'setMetadata', async () => {});
  const pedido = t.mock.method(MsEdgeTTS.prototype, 'toStream', () => ({
    audioStream: (async function* () {
      yield Buffer.from('audio');
      if (falhasRestantes-- > 0) throw new Error('Stream closed before the synthesis completed');
    })(),
  }));
  try {
    const arquivo = await sintetizarTemporario('oi, pista');
    assert.equal(fs.readFileSync(arquivo, 'utf8'), 'audio', 'nada da tentativa que falhou');
    assert.equal(pedido.mock.callCount(), 3);
    falhasRestantes = 9;
    await assert.rejects(sintetizarTemporario('oi, pista'), /Stream closed/);
    assert.equal(pedido.mock.callCount(), 6);
    assert.equal(ttsEmPausa(), false, 'as três tentativas contam como uma falha');
    falhasRestantes = 9;
    await assert.rejects(sintetizarTemporario('oi, pista'), /Stream closed/);
    assert.throws(() => disjuntorTts.verificar(), /em pausa por 20s/, 'queda rápida: pausa curta');
    disjuntorTts.reiniciar();
    disjuntorTts.falha({ semResposta: true });
    disjuntorTts.falha({ semResposta: true });
    assert.throws(() => disjuntorTts.verificar(), /em pausa por 60s/, 'sem resposta segura a fila: pausa longa');
  } finally {
    disjuntorTts.reiniciar();
    fs.rmSync(config.dadosDir, { recursive: true, force: true });
    config.dadosDir = dirAntes;
  }
});
