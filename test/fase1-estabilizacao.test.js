// Fase 1 da auditoria (v1.1.2): um teste para cada correção, sem áudio, OBS real nem rede.
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mock, test } from 'node:test';
import * as proto from 'tiktok-live-proto/v3';
import { config, desligavel, inteiro } from '../src/config.js';
import { venceuDesafio } from '../src/desafio.js';
import { proximaMeta, quantidadeValida } from '../src/meta.js';
import { prepararComentario, textoBloqueado } from '../src/moderation.js';
import { ObsController } from '../src/obs.js';
import { deveTentarReserva, terminouCedoDemais } from '../src/player.js';
import { ThankQueue, admitir, buildAnnouncement, prioridadeDe, retirarVencidos } from '../src/queue.js';
import { normalizarPresente } from '../src/tiktok.js';

// ---------- fila: presentes, eventos protegidos e vencidos (A01, M09) ----------

let seq = 0;
const item = (event, idadeSeg = 0, agora = 1_000_000) => ({
  event,
  priority: prioridadeDe(event),
  seq: seq++,
  at: agora - idadeSeg * 1000,
});
const rosa = (user = 'Ana') => ({ type: 'gift', user, giftName: 'Rosa', coins: 1 });
const galaxia = { type: 'gift', user: 'Bia', giftName: 'Galáxia', coins: 1000 };

test('presente grande tem prioridade acima de tudo; pequeno continua em 100', () => {
  assert.equal(prioridadeDe(galaxia), 110);
  assert.equal(prioridadeDe(rosa()), 100);
  assert.ok(prioridadeDe(galaxia) > prioridadeDe({ type: 'challenge_win' }));
});

test('fila cheia de rosas: o presentão entra e uma rosa sai (antes o presentão era descartado)', () => {
  const items = Array.from({ length: 50 }, () => item(rosa()));
  const r = admitir(items, galaxia, prioridadeDe(galaxia), 1_000_000);
  assert.equal(r.entra, true);
  assert.equal(r.removidos.length, 1);
  assert.equal(r.removidos[0].event.coins, 1);
});

test('fila cheia de rosas: o card da meta entra mesmo com prioridade menor que presente', () => {
  const items = Array.from({ length: 50 }, () => item(rosa()));
  const meta = { type: 'meta', alvo: 10 };
  assert.equal(admitir(items, meta, prioridadeDe(meta), 1_000_000).entra, true);
});

test('fila cheia de presentões: mais um presentão entra mesmo passando de 50', () => {
  const items = Array.from({ length: 50 }, () => item({ ...galaxia }));
  const r = admitir(items, galaxia, prioridadeDe(galaxia), 1_000_000);
  assert.equal(r.entra, true);
  assert.equal(r.removidos.length, 0);
});

test('fila cheia de rosas: mais uma rosa é recusada (empate não expulsa)', () => {
  const items = Array.from({ length: 50 }, () => item(rosa()));
  assert.equal(admitir(items, rosa('Caio'), 100, 1_000_000).entra, false);
});

test('comentários vencidos saem antes da admissão e não bloqueiam um share válido', () => {
  const items = Array.from({ length: 50 }, () => item({ type: 'comment', user: 'X' }, 120));
  const share = { type: 'share', user: 'Duda' };
  const r = admitir(items, share, prioridadeDe(share), 1_000_000);
  assert.equal(r.entra, true);
  assert.equal(r.vencidos.length, 50);
  assert.equal(items.length, 0);
});

test('vencedor do desafio é protegido: não vence o prazo na fila', () => {
  const items = [item({ type: 'challenge_win', user: 'Luna' }, 600), item({ type: 'join', user: 'X' }, 600)];
  const vencidos = retirarVencidos(items, 1_000_000);
  assert.deepEqual(vencidos.map((v) => v.event.type), ['join']);
  assert.equal(items[0].event.type, 'challenge_win');
});

test('fila encerrada não aceita mais nada (M04)', () => {
  const fila = new ThankQueue();
  fila.stop();
  assert.equal(fila.push(rosa()), false);
  assert.equal(fila.size, 0);
});

// ---------- meta e travas numéricas (A09) ----------

test('próxima meta: sempre acima do acumulado, em conta direta', () => {
  assert.equal(proximaMeta(5, 5, 5), 10);
  assert.equal(proximaMeta(5, 23, 5), 25);
  assert.equal(proximaMeta(5, 4, 5), 5); // ainda não bateu
  assert.equal(proximaMeta(5, 7, 0), 8); // passo inválido vira 1, não laço infinito
});

test('quantidade somada na meta: só inteiro positivo e seguro', () => {
  assert.equal(quantidadeValida(3), 3);
  for (const ruim of [0, -1, 1.5, Infinity, NaN, 1e30, '5']) assert.equal(quantidadeValida(ruim), 0);
});

test('presente com valores absurdos do protocolo vira número finito e limitado', () => {
  const data = proto.WebcastGiftMessage.decode(new Uint8Array(0));
  data.gift = { ...proto.Gift.decode(new Uint8Array(0)), name: 'Bug', diamondCount: Infinity, type: 2 };
  data.repeatCount = NaN;
  const p = normalizarPresente(data);
  assert.ok(Number.isFinite(p.coins));
  assert.equal(p.repeatCount, 1);
  assert.ok(p.coins <= 1_000_000);
});

test('config: inteiros fora da faixa caem no padrão; "0 desliga" respeita o mínimo ligado', () => {
  assert.equal(inteiro('0.0000001', 5), 5); // passo da meta minúsculo
  assert.equal(inteiro('7', 5), 7);
  assert.equal(inteiro('70000', 3000, { max: 65535 }), 3000); // porta inválida
  assert.equal(desligavel('0', 6, 1), 0);
  assert.equal(desligavel('-3', 6, 1), 0);
  assert.equal(desligavel('0.001', 6, 1), 1); // desafio a cada 0,001 min viraria metralhadora
  assert.equal(desligavel('10', 6, 1), 10);
});

// ---------- desafio (B02) ----------

test('desafio: dígitos ou letras a mais não vencem; acento e pontuação não atrapalham', () => {
  assert.equal(venceuDesafio('TEDDY123', 'TEDDY'), false);
  assert.equal(venceuDesafio('teddy!!!', 'TEDDY'), true);
  assert.equal(venceuDesafio('Trávolta', 'TRAVOLTA'), true);
  assert.equal(venceuDesafio('TRAVOLTA 🕺', 'TRAVOLTA'), true);
});

// ---------- moderação: o card mostra só o que foi moderado (A05) ----------

test('comentário longo: o card recebe exatamente o texto que a moderação analisou', () => {
  const longo = 'a'.repeat(205) + ' visite www.golpe.com';
  assert.equal(textoBloqueado(longo), true); // o texto inteiro tem link...
  const preparado = prepararComentario(longo);
  assert.equal(Array.from(preparado).length, 200);
  assert.doesNotMatch(preparado, /golpe/); // ...mas o que é analisado e exibido não
  const a = buildAnnouncement({ type: 'comment', user: 'Eva', text: longo });
  assert.equal(a.commentText, preparado);
});

test('comentário: quebras de linha e caracteres de controle saem', () => {
  assert.equal(prepararComentario('  oi\n\nTeddy\u0007 '), 'oi Teddy');
});

// ---------- player (A06) ----------

test('player: só tenta o reserva quando o ffplay falhou logo ao iniciar', () => {
  assert.equal(deveTentarReserva({ ok: false, estourou: false, code: 1, ms: 200 }), true);
  assert.equal(deveTentarReserva({ ok: false, estourou: false, code: 1, ms: 4000 }), false); // tocou parte
  assert.equal(deveTentarReserva({ ok: false, estourou: true, code: null, ms: 9000 }), false);
  assert.equal(deveTentarReserva({ ok: true, estourou: false, code: 0, ms: 3000 }), false);
});

test('player: "sucesso" em 0,1s de um áudio de 3s não conta como tocado (ffplay com arquivo corrompido)', () => {
  assert.equal(terminouCedoDemais({ ok: true, ms: 100 }, 3), true);
  assert.equal(terminouCedoDemais({ ok: true, ms: 3100 }, 3), false);
  assert.equal(terminouCedoDemais({ ok: true, ms: 100 }, 0), false); // duração desconhecida: não julga
});

// ---------- OBS: prazo e cena escolhida à mão (A07, A08) ----------

function obsFalso({ cenaInicial = 'danca_loop', conectaNunca = false } = {}) {
  const o = new EventEmitter();
  o.cena = cenaInicial;
  o.trocas = [];
  o.connect = () => (conectaNunca ? new Promise(() => {}) : Promise.resolve());
  o.disconnect = () => Promise.resolve();
  o.call = async (req, dados) => {
    if (req === 'GetCurrentProgramScene') return { currentProgramSceneName: o.cena };
    if (req === 'SetCurrentProgramScene') {
      o.trocas.push(dados.sceneName);
      o.cena = dados.sceneName;
      o.emit('CurrentProgramSceneChanged', { sceneName: dados.sceneName });
    }
    return {};
  };
  return o;
}

const escoar = async () => {
  for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r));
};

function comCenas(fn) {
  return async () => {
    const antes = { ...config.obs, danceRotateSeconds: config.danceRotateSeconds };
    Object.assign(config.obs, {
      danceScenes: ['danca_loop', 'danca_loop2'],
      sceneCelebration: 'comemoracao',
      sceneTalk: 'fala',
      sceneShare: '',
      sceneWelcome: '',
      sceneMoonwalk: '',
    });
    try {
      await fn();
    } finally {
      const { danceRotateSeconds, ...obs } = antes;
      Object.assign(config.obs, obs);
      config.danceRotateSeconds = danceRotateSeconds;
    }
  };
}

test('OBS: cena escolhida à mão pausa as trocas automáticas e volta quando o operador volta', comCenas(async () => {
  config.danceRotateSeconds = 0;
  const falso = obsFalso({ cenaInicial: 'intervalo' });
  const obs = new ObsController({ obs: falso });
  await obs.connect();
  assert.equal(obs.modoManual, true);
  await obs.celebrate(3);
  assert.deepEqual(falso.trocas, [], 'não pode sobrescrever a cena de intervalo');

  falso.emit('CurrentProgramSceneChanged', { sceneName: 'danca_loop' }); // operador voltou
  assert.equal(obs.modoManual, false);
  await obs.celebrate(3);
  assert.deepEqual(falso.trocas, ['comemoracao']);
  await obs.stop();
}));

test('OBS: o rodízio de danças não passa por cima da cena manual', comCenas(async () => {
  config.danceRotateSeconds = 25;
  mock.timers.enable({ apis: ['setInterval', 'setTimeout'] });
  try {
    const falso = obsFalso({ cenaInicial: 'danca_loop' });
    const obs = new ObsController({ obs: falso });
    await obs.connect();
    falso.emit('CurrentProgramSceneChanged', { sceneName: 'pausa' });
    mock.timers.tick(25000 * 3);
    await escoar();
    assert.deepEqual(falso.trocas, []);
    await obs.stop();
  } finally {
    mock.timers.reset();
  }
}));

test('OBS: conexão que não responde estoura o prazo em vez de travar a inicialização', comCenas(async () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    const obs = new ObsController({ obs: obsFalso({ conectaNunca: true }) });
    let terminou = false;
    obs.connect().then(() => (terminou = true));
    await escoar();
    assert.equal(terminou, false);
    mock.timers.tick(5000);
    await escoar();
    assert.equal(terminou, true);
    assert.equal(obs.connected, false);
    await obs.stop();
  } finally {
    mock.timers.reset();
  }
}));
