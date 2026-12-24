// Painel do operador: segurança (Host, senha, Origin, JSON, cabeçalhos) e comandos.
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import http from 'node:http';
import net from 'node:net';
import { after, before, test } from 'node:test';
import { config } from '../src/config.js';
import { controleIA } from '../src/llm.js';
import { criarOrquestracao } from '../src/orquestracao.js';
import { escolherToken, iniciarPainel } from '../src/painel.js';
import { SessaoLive } from '../src/sessao.js';

let painel;
let orq;
let host;
let avisosAoOverlay = 0;
const obs = { connected: true, modoManual: false, celebrate() {}, showTemporary() {}, proximaDanca: async () => true };

before(async () => {
  Object.assign(config.painel, { enabled: true, port: 0, token: '' });
  const sessao = new SessaoLive();
  const overlay = { broadcast() {}, atualizarConfig: () => avisosAoOverlay++, definirEstado() {} };
  orq = criarOrquestracao({
    sessao,
    overlay,
    obs,
    opcoesFila: {
      _preparar: async (ev) => ({ announcement: { type: ev.type, nome: ev.user, phrase: '<b>oi</b>' }, audioFiles: [], duracoes: [] }),
      _tocar: (_a, _f, _d, signal) => new Promise((r) => signal.addEventListener('abort', r, { once: true })),
    },
  });
  const tiktok = new EventEmitter();
  tiktok.currentViewers = 7;
  orq.ligarTikTok(tiktok);
  painel = await iniciarPainel({ orq, sessao, tiktok, obs, overlay });
  host = `127.0.0.1:${painel.porta}`;
});

after(async () => {
  orq.queue.stop();
  await painel?.parar();
  Object.assign(controleIA, { silenciada: false, chatSuspenso: false });
});

// Requisição crua (o fetch não deixa trocar o Host)
function pedir(caminho, { metodo = 'GET', cabecalhos = {}, corpo } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request(
      { host: '127.0.0.1', port: painel.porta, path: caminho, method: metodo, headers: { host, ...cabecalhos } },
      (res) => {
        let dados = '';
        res.on('data', (d) => (dados += d));
        res.on('end', () => {
          let json = null;
          try {
            json = JSON.parse(dados);
          } catch {
            // não é JSON
          }
          resolve({ status: res.statusCode, cabecalhos: res.headers, json, texto: dados });
        });
      }
    );
    req.on('error', reject);
    if (corpo) req.write(corpo);
    req.end();
  });
}
const auth = () => ({ authorization: `Bearer ${painel.token}` });
const comando = (acao, extra = {}, cabecalhos = {}) =>
  pedir('/api/comando', {
    metodo: 'POST',
    corpo: JSON.stringify({ acao, ...extra }),
    cabecalhos: { ...auth(), origin: `http://${host}`, 'content-type': 'application/json', ...cabecalhos },
  });

test('senha: gerada com 24 bytes quando o .env não tem; curta demais é trocada', () => {
  assert.ok(Buffer.from(escolherToken(''), 'base64url').length === 24);
  assert.notEqual(escolherToken('curta'), 'curta');
  assert.equal(escolherToken('uma-senha-bem-comprida-123'), 'uma-senha-bem-comprida-123');
});

test('escuta só em 127.0.0.1', async () => {
  const conecta = (h) =>
    new Promise((res) => {
      const s = net.connect(painel.porta, h);
      s.on('connect', () => (s.destroy(), res(true)));
      s.on('error', () => res(false));
    });
  assert.equal(await conecta('127.0.0.1'), true);
});

test('Host diferente é recusado (proteção contra DNS rebinding)', async () => {
  const r = await pedir('/api/estado', { cabecalhos: { ...auth(), host: 'site-malicioso.com:80' } });
  assert.equal(r.status, 421);
});

test('API sem senha ou com senha errada: 401', async () => {
  assert.equal((await pedir('/api/estado')).status, 401);
  assert.equal((await pedir('/api/estado', { cabecalhos: { authorization: 'Bearer errada' } })).status, 401);
});

test('estado com senha: dados mínimos, sem a senha, com cabeçalhos de segurança', async () => {
  const r = await pedir('/api/estado', { cabecalhos: auth() });
  assert.equal(r.status, 200);
  assert.equal(r.json.live.espectadores, 7);
  assert.equal(typeof r.json.fila.estado, 'string');
  assert.doesNotMatch(r.texto, new RegExp(painel.token));
  assert.match(r.cabecalhos['content-security-policy'], /frame-ancestors 'none'/);
  assert.equal(r.cabecalhos['cache-control'], 'no-store');
  assert.equal(r.cabecalhos['referrer-policy'], 'no-referrer');
});

test('comando sem Origin, com Origin de outro site ou sem JSON é recusado', async () => {
  assert.equal((await comando('pausar', {}, { origin: '' })).status, 403);
  assert.equal((await comando('pausar', {}, { origin: 'https://site-malicioso.com' })).status, 403);
  const semJson = await pedir('/api/comando', {
    metodo: 'POST',
    corpo: 'acao=pausar',
    cabecalhos: { ...auth(), origin: `http://${host}`, 'content-type': 'application/x-www-form-urlencoded' },
  });
  assert.equal(semJson.status, 415);
  assert.equal(orq.queue.pausada, false, 'nada disso pausou a fila');
});

test('comandos: pausar, retomar, silenciar/reativar a IA e suspender o chat', async () => {
  assert.equal((await comando('pausar')).json.ok, true);
  assert.equal(orq.queue.pausada, true);
  assert.equal((await comando('retomar')).json.ok, true);
  assert.equal(orq.queue.pausada, false);
  await comando('silenciar_ia');
  assert.equal(controleIA.silenciada, true);
  await comando('reativar_ia');
  assert.equal(controleIA.silenciada, false);
  await comando('suspender_chat');
  assert.equal(controleIA.chatSuspenso, true);
  await comando('retomar_chat');
  assert.equal(controleIA.chatSuspenso, false);
  assert.equal((await comando('apagar_tudo')).status, 400, 'comando desconhecido');
});

test('interromper usa o id da fala na tela: id velho não corta a fala atual', async () => {
  orq.queue.push({ type: 'follow', user: 'Ana' });
  await new Promise((r) => setTimeout(r, 30));
  const { json } = await pedir('/api/estado', { cabecalhos: auth() });
  const id = json.fila.apresentacao.id;
  assert.equal((await comando('interromper', { id: id + 99 })).json.mensagem, 'Essa fala já tinha terminado.');
  assert.ok(orq.queue.apresentacao, 'continua falando');
  assert.equal((await comando('interromper', { id })).json.mensagem, 'Fala interrompida.');
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(orq.queue.apresentacao, null);
});

test('página do painel é servida com a mesma proteção', async () => {
  const r = await pedir('/');
  assert.equal(r.status, 200);
  assert.match(r.texto, /painel do operador/);
  assert.match(r.cabecalhos['content-security-policy'], /script-src 'self'/);
});

test('porta ocupada: o painel desliga sozinho, sem derrubar nada', async () => {
  const antes = config.painel.port;
  config.painel.port = painel.porta; // já em uso pelo painel deste teste
  try {
    const outro = await iniciarPainel({
      orq,
      sessao: new SessaoLive(),
      tiktok: new EventEmitter(),
      obs,
    });
    assert.equal(outro, null);
  } finally {
    config.painel.port = antes;
  }
});

test('silenciar a IA ou suspender o chat atualiza o banner do overlay na hora', async () => {
  for (const acao of ['silenciar_ia', 'reativar_ia', 'suspender_chat', 'retomar_chat']) {
    const antes = avisosAoOverlay;
    await comando(acao);
    assert.equal(avisosAoOverlay, antes + 1, acao);
  }
});

test('comando que não teve efeito vem marcado (a página não mostra como sucesso)', async () => {
  const r = await comando('retomar'); // nada estava pausado
  assert.equal(r.json.ok, true);
  assert.equal(r.json.feito, false);
  assert.equal((await comando('pausar')).json.feito, true);
  assert.equal((await comando('retomar')).json.feito, true);
});

test('corpo que não é JSON válido responde em JSON, sem detalhes internos', async () => {
  const r = await pedir('/api/comando', {
    metodo: 'POST',
    corpo: '{"acao":',
    cabecalhos: { ...auth(), origin: `http://${host}`, 'content-type': 'application/json' },
  });
  assert.equal(r.status, 400);
  assert.equal(r.json?.ok, false);
  assert.doesNotMatch(r.texto, /node_modules|at .*\.js/);
});

test('descarte sem pessoa (meta, desafio) não inventa o nome "amigo"', async () => {
  orq.eventos.emit('descarte', { tipo: 'meta', dados: { type: 'meta' } });
  orq.eventos.emit('descarte', { tipo: 'join', dados: { type: 'join', user: 'Ana' } });
  const { json } = await pedir('/api/estado', { cabecalhos: auth() });
  assert.deepEqual(json.descartesRecentes.slice(0, 2).map((d) => [d.tipo, d.quem]), [['join', 'Ana'], ['meta', '']]);
});

test('encerrar não espera uma aba com a conexão aberta e parada (Ctrl+C na hora)', async () => {
  const outro = await iniciarPainel({ orq, sessao: new SessaoLive(), tiktok: new EventEmitter(), obs });
  const aba = net.connect(outro.porta, '127.0.0.1');
  aba.on('error', () => {});
  await new Promise((r) => aba.on('connect', r));
  await new Promise((r) => setTimeout(r, 50));
  let prazo;
  const resultado = await Promise.race([
    outro.parar().then(() => 'parou'),
    new Promise((r) => (prazo = setTimeout(() => r('preso'), 1500))),
  ]);
  clearTimeout(prazo);
  aba.destroy();
  assert.equal(resultado, 'parou');
});
