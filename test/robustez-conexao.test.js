// Prazo da conexão com o TikTok e corridas entre uma tentativa vencida e a próxima.
// Sem rede: a conexão é falsa e o relógio é simulado.
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { afterEach, beforeEach, mock, test } from 'node:test';
import * as proto from 'tiktok-live-proto/v3';
import { config } from '../src/config.js';
import { ObsController } from '../src/obs.js';
import { criarRecargaDoOverlay } from '../src/teddy.js';
import { PRAZO_ASSINATURA_MS, TikTokSource, criarConexaoReal } from '../src/tiktok.js';

const PRAZO = 45000;

const escoar = async () => {
  for (let i = 0; i < 30; i++) await new Promise((r) => setImmediate(r));
};

// Cada connect() fica pendente até o teste chamar resolver()/rejeitar(), como um servidor
// de assinatura que aceita o pedido e não responde.
function fabricaPendente() {
  const criadas = [];
  const fabrica = () => {
    const c = new EventEmitter();
    c.desconexoes = 0;
    c.connect = () =>
      new Promise((resolve, reject) => {
        c.resolver = (roomId) => resolve({ roomId });
        c.rejeitar = (msg) => reject(new Error(msg));
      });
    c.disconnect = async () => void c.desconexoes++;
    criadas.push(c);
    return c;
  };
  return { fabrica, criadas };
}

const presente = (msgId, nome) => {
  const vazio = (tipo) => proto[tipo].decode(new Uint8Array(0));
  return {
    ...vazio('WebcastGiftMessage'),
    common: { ...vazio('CommonMessageData'), msgId },
    user: { ...vazio('User'), nickname: nome, id: '77' },
    gift: { ...vazio('Gift'), name: 'Rosa', diamondCount: 1, type: 2 },
    repeatCount: 1,
  };
};

const observar = (fonte) => {
  const vistos = [];
  fonte.on('connected', (i) => vistos.push(`connected ${i.roomId}`));
  fonte.on('disconnected', () => vistos.push('disconnected'));
  fonte.on('gift', (g) => vistos.push(`gift ${g.user}`));
  return vistos;
};

let antes;
let soltas; // promessas rejeitadas sem dono: em produção derrubam o processo
const anotarSolta = (e) => soltas.push(e.message);
beforeEach(() => {
  antes = { simulator: config.simulator, tiktokUsername: config.tiktokUsername, tiktokWaitForLive: config.tiktokWaitForLive };
  Object.assign(config, { simulator: false, tiktokUsername: 'teste', tiktokWaitForLive: true });
  soltas = [];
  process.on('unhandledRejection', anotarSolta);
  mock.timers.enable({ apis: ['setTimeout'] });
});
afterEach(() => {
  mock.timers.reset();
  process.off('unhandledRejection', anotarSolta);
  Object.assign(config, antes);
});

test('primeira conexão que nunca responde: vence no prazo, é descartada e a próxima é agendada', async () => {
  const { fabrica, criadas } = fabricaPendente();
  const fonte = new TikTokSource({ criarConexao: fabrica });
  const vistos = observar(fonte);
  let retornou = false;
  const inicio = fonte.start().then(() => (retornou = true));
  await escoar();

  mock.timers.tick(PRAZO - 1);
  await escoar();
  assert.equal(retornou, false, 'antes do prazo continua esperando');
  mock.timers.tick(1);
  await escoar();
  assert.equal(retornou, true, 'start() volta no prazo (o resto do programa depende disso)');
  await inicio;
  assert.equal(criadas[0].desconexoes, 1);
  assert.equal(criadas[0].eventNames().length, 0, 'a conexão vencida fica sem ouvintes');

  mock.timers.tick(10000);
  await escoar();
  assert.equal(criadas.length, 2, 'tentou de novo');
  criadas[1].resolver('A');
  await escoar();
  assert.deepEqual(vistos, ['connected A']);
  fonte.stop();
});

test('com TIKTOK_WAIT_FOR_LIVE=false, o prazo vencido vira um erro claro', async () => {
  config.tiktokWaitForLive = false;
  const { fabrica } = fabricaPendente();
  const fonte = new TikTokSource({ criarConexao: fabrica, prazoConexaoMs: 3000 });
  const inicio = assert.rejects(fonte.start(), /não respondeu em 3s/);
  await escoar();
  mock.timers.tick(3000);
  await inicio;
  fonte.stop();
});

test('reconexão que nunca responde também vence, e o Teddy segue tentando', async () => {
  const { fabrica, criadas } = fabricaPendente();
  const fonte = new TikTokSource({ criarConexao: fabrica });
  const vistos = observar(fonte);
  const inicio = fonte.start();
  await escoar();
  criadas[0].resolver('A');
  await inicio;
  criadas[0].emit('disconnected');

  mock.timers.tick(10000); // 1ª reconexão: fica pendurada
  await escoar();
  mock.timers.tick(PRAZO);
  await escoar();
  mock.timers.tick(20000); // 2ª reconexão
  await escoar();
  assert.equal(criadas.length, 3);
  criadas[2].resolver('A');
  await escoar();
  assert.deepEqual(vistos, ['connected A', 'disconnected', 'connected A']);
  fonte.stop();
});

test('conexão vencida que completa depois não anuncia, não solta eventos e é fechada de vez', async () => {
  const { fabrica, criadas } = fabricaPendente();
  const fonte = new TikTokSource({ criarConexao: fabrica });
  const vistos = observar(fonte);
  const inicio = fonte.start();
  await escoar();
  criadas[0].emit('gift', presente('1', 'Bia')); // lote inicial da conexão que vai vencer
  mock.timers.tick(PRAZO);
  await inicio;
  mock.timers.tick(10000);
  await escoar();
  criadas[1].emit('gift', presente('2', 'Caio')); // lote inicial da nova: ainda segurado

  criadas[0].resolver('A');
  await escoar();
  criadas[0].emit('gift', presente('3', 'Duda'));
  criadas[0].emit('disconnected');
  await escoar();
  assert.deepEqual(vistos, [], 'nada da vencida passa, e o lote da nova continua segurado');
  // Na biblioteca, o disconnect() durante a conexão não aborta nada: se ela completar depois,
  // o WebSocket abre. Por isso precisa ser fechada DE NOVO.
  assert.equal(criadas[0].desconexoes, 2);

  criadas[1].resolver('A');
  await escoar();
  assert.deepEqual(vistos, ['connected A', 'gift Caio']);
  mock.timers.tick(120000);
  await escoar();
  assert.equal(criadas.length, 2, 'a vencida não agendou outra reconexão');
  assert.equal(criadas[1].desconexoes, 0, 'a conexão nova continua de pé');
  fonte.stop();
});

test('conexão vencida que falha depois não deixa promessa rejeitada solta', async () => {
  const { fabrica, criadas } = fabricaPendente();
  const fonte = new TikTokSource({ criarConexao: fabrica });
  const inicio = fonte.start();
  await escoar();
  // disconnect() que lança na hora também não pode atrapalhar
  criadas[0].disconnect = () => {
    throw new Error('disconnect quebrado');
  };
  mock.timers.tick(PRAZO);
  await inicio;
  criadas[0].rejeitar('assinatura recusada');
  await escoar();
  assert.deepEqual(soltas, []);
  mock.timers.tick(10000);
  await escoar();
  assert.equal(criadas.length, 2);
  fonte.stop();
});

test('stop() durante a espera: start() termina e nada fica agendado', async () => {
  const { fabrica, criadas } = fabricaPendente();
  const fonte = new TikTokSource({ criarConexao: fabrica });
  const vistos = observar(fonte);
  let retornou = false;
  fonte.start().then(() => (retornou = true));
  await escoar();
  fonte.stop();
  await escoar();
  assert.equal(retornou, true, 'start() não fica pendurado até o prazo');
  mock.timers.tick(PRAZO + 120000);
  await escoar();
  assert.equal(criadas.length, 1, 'nenhuma tentativa nova');

  criadas[0].resolver('A');
  await escoar();
  assert.deepEqual(vistos, []);
  assert.equal(criadas[0].desconexoes, 2, 'fechada no stop() e de novo quando completou');
  assert.deepEqual(soltas, []);
});

test('stop() antes de a conexão ser criada: ela nem chega a conectar', async () => {
  const { fabrica, criadas } = fabricaPendente();
  const fonte = new TikTokSource({ criarConexao: fabrica });
  const inicio = fonte.start(); // ainda carregando a biblioteca
  fonte.stop();
  await escoar();
  await inicio;
  assert.equal(criadas.filter((c) => c.resolver).length, 0, 'connect() não foi chamado');
});

test('tentativa antiga que falha depois da nova conectar não derruba a nova', async () => {
  // O WebSocket pode cair com o connect() ainda pendente: a reconexão conecta, e só depois
  // a tentativa antiga falha. Antes essa falha agendava outra reconexão por cima da boa.
  const { fabrica, criadas } = fabricaPendente();
  const fonte = new TikTokSource({ criarConexao: fabrica });
  const vistos = observar(fonte);
  fonte.start();
  await escoar();
  criadas[0].emit('disconnected');
  mock.timers.tick(10000);
  await escoar();
  criadas[1].resolver('A');
  await escoar();
  criadas[0].rejeitar('socket fechado');
  await escoar();
  mock.timers.tick(120000);
  await escoar();
  assert.equal(criadas.length, 2);
  assert.deepEqual(vistos, ['disconnected', 'connected A']);
  fonte.stop();
});

test('o pedido de assinatura da conexão real tem prazo próprio (sem rede: só monta o objeto)', async () => {
  const c = await criarConexaoReal('teddy_teste');
  assert.equal(c.apiClient.configuration.baseOptions.timeout, PRAZO_ASSINATURA_MS);
  assert.ok(PRAZO_ASSINATURA_MS < PRAZO);
});

// ---------- OBS ----------

test('OBS que termina de conectar depois do stop() não volta à ativa (nem liga o rodízio)', async () => {
  const antes = { rodizio: config.danceRotateSeconds, cenas: config.obs.danceScenes };
  config.danceRotateSeconds = 25;
  config.obs.danceScenes = ['danca_loop', 'danca_loop2'];
  try {
    let responder;
    const falso = Object.assign(new EventEmitter(), {
      connect: async () => {},
      call: () => new Promise((r) => (responder = r)),
      disconnect: async () => {},
    });
    const obs = new ObsController({ obs: falso });
    const conectando = obs.connect();
    await escoar();
    await obs.stop();
    responder({ currentProgramSceneName: 'danca_loop' });
    await conectando;
    const rodizio = obs.idleTimer;
    if (rodizio) clearInterval(rodizio); // sem isto, a falha deste teste prenderia o processo
    assert.equal(rodizio, null, 'o rodízio de danças ficaria ligado para sempre');
    assert.equal(obs.connected, false);
  } finally {
    config.danceRotateSeconds = antes.rodizio;
    config.obs.danceScenes = antes.cenas;
  }
});

test('OBS aberto antes do Teddy: recarrega só a fonte Navegador do overlay', async () => {
  const urls = {
    overlay: `http://localhost:${config.overlayPort}`,
    'overlay com senha': `http://127.0.0.1:${config.overlayPort}/?token=x`,
    'porta parecida': `http://localhost:${config.overlayPort}0/`,
    alertas: 'https://exemplo.invalid/alertas',
    vazia: undefined,
  };
  const apertados = [];
  const falso = Object.assign(new EventEmitter(), {
    async connect() {},
    async disconnect() {},
    async call(nome, dados) {
      if (nome === 'GetCurrentProgramScene') return { currentProgramSceneName: 'danca_loop' };
      if (nome === 'GetInputList') return { inputs: Object.keys(urls).map((inputName) => ({ inputName })) };
      if (nome === 'GetInputSettings') return { inputSettings: { url: urls[dados.inputName] } };
      if (nome === 'PressInputPropertiesButton') return void apertados.push([dados.inputName, dados.propertyName]);
      return {};
    },
  });
  const obs = new ObsController({ obs: falso });
  assert.equal(await obs.recarregarOverlay(), 0, 'sem conexão com o OBS não tenta nada');
  await obs.connect();
  try {
    assert.equal(await obs.recarregarOverlay(), 2);
    assert.deepEqual(apertados, [['overlay', 'refreshnocache'], ['overlay com senha', 'refreshnocache']]);
  } finally {
    await obs.stop();
  }
});

test('overlay em branco no OBS: recarrega até conectar, no máximo três vezes, e nunca com ele no ar', async () => {
  const overlay = { clientes: 0 };
  let recargas = 0;
  const obs = { connected: false, recarregarOverlay: async () => ++recargas };
  const verificar = criarRecargaDoOverlay({ overlay, obs });
  await verificar();
  assert.equal(recargas, 0, 'OBS fechado');
  obs.connected = true;
  overlay.clientes = 1;
  await verificar();
  assert.equal(recargas, 0, 'overlay conectado');
  overlay.clientes = 0;
  for (let i = 0; i < 5; i++) await verificar();
  assert.equal(recargas, 3);
});
