// Memória de espectadores: adesão, pseudonimização, retorno, esquecer, ordem dos comandos,
// trava da pasta, retenção e a ligação com a orquestração.
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, test } from 'node:test';
import { config } from '../src/config.js';
import { buildAnnouncement, ordinalDaNoite, tituloDaPista } from '../src/frases.js';
import { prioridadeDe } from '../src/fila-politica.js';
import { abrirMemoria, comandoDeMemoria, instanteDoComando } from '../src/memoria.js';
import { criarOrquestracao } from '../src/orquestracao.js';
import { SessaoLive } from '../src/sessao.js';
import { idNumericoDe } from '../src/tiktok-normalizar.js';
import { ehVozTemporaria, limparVozTemporaria } from '../src/tts.js';

const abertas = [];
const pastas = [];
afterEach(() => {
  // Windows trava o arquivo aberto: fecha antes de apagar a pasta
  for (const m of abertas.splice(0)) m.fechar();
  for (const d of pastas.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});

const silencio = () => {};
function pasta() {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'teddy-memoria-'));
  pastas.push(d);
  return d;
}
async function abrir(dir, relogio, extra = {}) {
  const m = await abrirMemoria({ dir, agora: () => relogio.t, log: silencio, ...extra });
  if (m) abertas.push(m);
  return m;
}
const fechar = (m) => {
  abertas.splice(abertas.indexOf(m), 1);
  m.fechar();
};
// Comentário "real" de agora: horário em ms (13 dígitos), como o TikTok manda
const cmd = (relogio, idNum, text, msgId = String(Math.random())) => ({ idNum, text, criadoEm: String(relogio.t), msgId });

test('comando: só o comentário inteiro !lembrar / !esquecer (maiúsculas e espaços valem)', () => {
  assert.equal(comandoDeMemoria('!lembrar'), 'lembrar');
  assert.equal(comandoDeMemoria('  !ESQUECER '), 'esquecer');
  assert.equal(comandoDeMemoria('quero !lembrar'), null);
  assert.equal(comandoDeMemoria('lembrar'), null);
  assert.equal(comandoDeMemoria(undefined), null);
});

test('horário do comando: ms e s; recusa futuro, antigo, de antes do início e inválido', () => {
  const agora = 1_766_246_400_000;
  const inicio = agora - 60_000;
  assert.equal(instanteDoComando(String(agora), { agora, inicio }), agora);
  assert.equal(instanteDoComando(String(agora / 1000), { agora, inicio }), agora);
  assert.equal(instanteDoComando(String(agora + 31_000), { agora, inicio }), null, 'futuro');
  assert.equal(instanteDoComando(String(agora - 121_000), { agora, inicio: 0 }), null, 'mais de 2 min');
  assert.equal(instanteDoComando(String(inicio - 1000), { agora, inicio }), null, 'antes desta execução');
  assert.equal(instanteDoComando('abc', { agora, inicio }), null);
  assert.equal(instanteDoComando(undefined, { agora, inicio }), null);
});

test('id numérico: idStr/id com dígitos; "0", vazio e apelido não servem', () => {
  assert.equal(idNumericoDe({ idStr: '7001', id: '9' }), '7001');
  assert.equal(idNumericoDe({ idStr: '0', id: '42' }), '42');
  assert.equal(idNumericoDe({ idStr: '', id: '0', uniqueId: 'ana' }), null);
  assert.equal(idNumericoDe({ displayId: '123' }), null, 'displayId pode ser trocado: não conta');
});

test('adesão: só em live real confirmada; o arquivo não guarda apelido nem id', async () => {
  const dir = pasta();
  const relogio = { t: 1_766_246_400_000 };
  const m = await abrir(dir, relogio);
  assert.deepEqual(m.tratarComando(cmd(relogio, '987654321', '!lembrar')), {
    acao: 'lembrar', recusado: 'fora de uma live real confirmada',
  });
  m.definirSala('sala-1');
  assert.equal(m.tratarComando(cmd(relogio, null, '!lembrar')).recusado, 'sem id numérico do TikTok');
  relogio.t += 1000;
  const r = m.tratarComando(cmd(relogio, '987654321', '!lembrar'));
  assert.equal(r.resultado, 'aderiu');
  assert.equal(m.estado().pessoas, 1);
  relogio.t += 1000;
  assert.equal(m.tratarComando(cmd(relogio, '987654321', '!lembrar')).resultado, 'ja_aderido');

  const colunas = m.db.prepare('PRAGMA table_info(espectadores)').all().map((c) => c.name);
  assert.deepEqual(colunas, ['chave', 'primeira_vez', 'ultima_vez', 'lives', 'ultima_sala', 'adesao_em', 'aviso_versao']);
  fechar(m);
  const bytes = fs.readFileSync(path.join(dir, 'memoria.sqlite')).toString('latin1');
  assert.ok(!bytes.includes('987654321'), 'o id do TikTok não vai para o arquivo (só a chave HMAC)');
});

test('retorno: a partir da 2ª live, uma vez por live; lives contadas uma vez por sala', async () => {
  const dir = pasta();
  const relogio = { t: 1_766_246_400_000 };
  let m = await abrir(dir, relogio);
  m.definirSala('sala-1');
  relogio.t += 1000;
  m.tratarComando(cmd(relogio, '555', '!lembrar'));
  assert.equal(m.aoEntrar('555'), null, 'na live em que aderiu, não tem "olha quem voltou"');
  fechar(m);

  relogio.t += 24 * 60 * 60 * 1000; // dia seguinte, outra live
  m = await abrir(dir, relogio);
  m.definirSala('sala-2');
  assert.deepEqual(m.aoEntrar('555').vezes, 2);
  assert.equal(m.aoEntrar('555'), null, 'saiu e entrou de novo na mesma live: não repete');
  assert.equal(m.aoEntrar('999'), null, 'quem não aderiu nunca é cumprimentado');
  assert.equal(m.descarregar(), 1);
  fechar(m);

  relogio.t += 24 * 60 * 60 * 1000;
  m = await abrir(dir, relogio);
  m.definirSala('sala-3');
  m.registrarPresenca('555'); // comentou antes de "entrar" (já estava na sala)
  assert.equal(m.aoEntrar('555').vezes, 3);
});

test('esquecer: apaga na hora, avisa, e o lote pendente não recria a pessoa', async () => {
  const dir = pasta();
  const relogio = { t: 1_766_246_400_000 };
  const m = await abrir(dir, relogio);
  m.definirSala('sala-1');
  relogio.t += 1000;
  m.tratarComando(cmd(relogio, '777', '!lembrar'));
  m.definirSala('sala-2');
  m.registrarPresenca('777'); // entra no lote de 30 s
  const esquecidos = [];
  m.on('esquecido', (c) => esquecidos.push(c));
  relogio.t += 1000;
  assert.equal(m.tratarComando(cmd(relogio, '777', '!esquecer')).resultado, 'esqueceu');
  assert.equal(esquecidos.length, 1);
  m.descarregar();
  assert.equal(m.db.prepare('SELECT count(*) AS n FROM espectadores').get().n, 0);
  assert.equal(m.aoEntrar('777'), null);
});

test('ordem dos comandos: antigo, repetido e empate (esquecer vence) são recusados', async () => {
  const dir = pasta();
  const relogio = { t: 1_766_246_400_000 };
  const m = await abrir(dir, relogio);
  m.definirSala('sala-1');
  relogio.t += 5000;
  const t = relogio.t;
  assert.equal(m.tratarComando({ idNum: '1', text: '!esquecer', criadoEm: String(t), msgId: 'a' }).resultado, 'esqueceu');
  assert.equal(m.tratarComando({ idNum: '1', text: '!esquecer', criadoEm: String(t), msgId: 'a' }).recusado, 'comando repetido');
  assert.equal(m.tratarComando({ idNum: '1', text: '!lembrar', criadoEm: String(t), msgId: 'b' }).recusado, 'empate: esquecer vence');
  assert.equal(m.tratarComando({ idNum: '1', text: '!lembrar', criadoEm: String(t - 1000), msgId: 'c' }).recusado, 'comando fora de ordem');
  assert.equal(m.estado().pessoas, 0);
});

test('trava: um processo por pasta; solta ao fechar', async () => {
  const dir = pasta();
  const relogio = { t: 1_766_246_400_000 };
  const linhas = [];
  const a = await abrir(dir, relogio);
  assert.equal(await abrir(dir, relogio, { log: (_a, msg) => linhas.push(msg) }), null);
  assert.match(linhas.join('\n'), /em uso por outro processo/);
  fechar(a);
  assert.ok(await abrir(dir, relogio), 'depois de fechar, abre de novo');
});

test('retenção: quem some por mais de MEMORIA_RETENCAO_DIAS é apagado ao abrir', async () => {
  const dir = pasta();
  const relogio = { t: 1_766_246_400_000 };
  let m = await abrir(dir, relogio);
  m.definirSala('sala-1');
  relogio.t += 1000;
  m.tratarComando(cmd(relogio, '1', '!lembrar'));
  fechar(m);
  relogio.t += 181 * 24 * 60 * 60 * 1000;
  m = await abrir(dir, relogio, { retencaoDias: 180 });
  assert.equal(m.estado().pessoas, 0);
});

test('frases do retorno: ordinal da noite, título neutro, fala pessoal sem cache', () => {
  assert.equal(ordinalDaNoite(3), 'terceira');
  assert.equal(ordinalDaNoite(12), '12ª');
  assert.equal(tituloDaPista(2), '');
  assert.match(tituloDaPista(3), /cadeira cativa/);
  assert.match(tituloDaPista(10), /Lenda do Globo/);
  const a = buildAnnouncement({ type: 'retorno', user: 'Ana', vezes: 3, chaveMemoria: 'k' });
  assert.equal(a.privado, true);
  assert.match(a.phrase, /terceira noite/);
  assert.match(a.phrase, /cadeira cativa/);
  const c = buildAnnouncement({ type: 'memoria', user: 'Ana', resultado: 'esqueceu' });
  assert.equal(c.privado, true);
  assert.equal(c.overlaySeconds, 0);
  assert.ok(prioridadeDe({ type: 'retorno' }) > prioridadeDe({ type: 'join' }));
});

test('voz temporária: só os arquivos da pasta própria; varredura apaga tudo', async () => {
  const antes = config.dadosDir;
  config.dadosDir = pasta();
  try {
    const dirVoz = path.join(config.dadosDir, 'voz-temporaria');
    fs.mkdirSync(dirVoz, { recursive: true });
    const f = path.join(dirVoz, 'x.mp3');
    fs.writeFileSync(f, 'a');
    assert.equal(ehVozTemporaria(f), true);
    assert.equal(ehVozTemporaria(path.join(config.dadosDir, 'outro.mp3')), false);
    assert.equal(await limparVozTemporaria(), 1);
    assert.equal(fs.existsSync(f), false);
  } finally {
    config.dadosDir = antes;
  }
});

// ---------- ligação com a orquestração ----------

function montarOrq({ welcomeEvery = 3 } = {}) {
  const sessao = new SessaoLive();
  const enfileirados = [];
  const eventos = [];
  const orq = criarOrquestracao({
    sessao,
    overlay: { broadcast() {}, atualizarConfig() {}, definirEstado() {} },
    obs: { celebrate() {}, showTemporary() {} },
    cfg: { ...config, welcomeEvery, logChat: false },
    opcoesFila: {
      _preparar: async (ev) => {
        enfileirados.push(ev);
        return null; // não anuncia: só registra o que entrou
      },
    },
  });
  orq.eventos.on('evento', (e) => eventos.push(e.tipo));
  const tiktok = new EventEmitter();
  tiktok.currentViewers = 5;
  orq.ligarTikTok(tiktok);
  return { orq, tiktok, enfileirados, eventos };
}
const escoar = async () => {
  for (let i = 0; i < 30; i++) await new Promise((r) => setImmediate(r));
};

test('orquestração: !lembrar não vai para a IA nem para os ouvintes; vira confirmação', async () => {
  const dir = pasta();
  const relogio = { t: Date.now() };
  const m = await abrir(dir, relogio);
  const { orq, tiktok, enfileirados, eventos } = montarOrq();
  orq.usarMemoria(m);
  tiktok.emit('connected', { mode: 'live', roomId: 'sala-1', novaSala: true, primeira: true });
  tiktok.emit('comment', { user: 'Ana', id: '1', idNum: '1', text: '!lembrar', criadoEm: String(Date.now()), msgId: 'm1' });
  await escoar();
  assert.deepEqual(enfileirados.map((e) => [e.type, e.resultado]), [['memoria', 'aderiu']]);
  assert.ok(!eventos.includes('comment'), 'o comando não chega aos ouvintes (painel, diretor, cortes)');
  orq.queue.stop();
});

test('orquestração: simulador nunca conta como live real', async () => {
  const dir = pasta();
  const relogio = { t: Date.now() };
  const m = await abrir(dir, relogio);
  const { orq, tiktok, enfileirados } = montarOrq();
  orq.usarMemoria(m);
  tiktok.emit('connected', { mode: 'simulator', roomId: 'simulador', novaSala: true, primeira: true });
  tiktok.emit('comment', { user: 'Ana', idNum: '1', text: '!lembrar', criadoEm: String(Date.now()), msgId: 'm1' });
  await escoar();
  assert.equal(enfileirados.length, 0);
  assert.equal(m.estado().pessoas, 0);
  orq.queue.stop();
});

test('orquestração: retorno fura o 1-a-cada-N; WELCOME_EVERY=0 desliga; esquecer tira da fila', async () => {
  const dir = pasta();
  const relogio = { t: Date.now() - 1000 };
  // Live 1: adesão
  let m = await abrir(dir, relogio);
  m.definirSala('sala-1');
  m.tratarComando({ idNum: '42', text: '!lembrar', criadoEm: String(relogio.t), msgId: 'x' });
  fechar(m);

  // Live 2: entra e é reconhecida (a 1ª entrada da live, que no 1-a-cada-3 não teria fala)
  relogio.t = Date.now();
  m = await abrir(dir, relogio);
  const { orq, tiktok, enfileirados } = montarOrq({ welcomeEvery: 3 });
  orq.usarMemoria(m);
  orq.queue.pausar(); // segura a fila para ver o que está pendente
  tiktok.emit('connected', { mode: 'live', roomId: 'sala-2', novaSala: true, primeira: true });
  tiktok.emit('join', { user: 'Bia', idNum: '42' });
  assert.deepEqual(orq.queue.items.map((it) => [it.event.type, it.event.vezes]), [['retorno', 2]]);

  // Pediu para esquecer antes de ser anunciada: o retorno pendente sai da fila
  tiktok.emit('comment', { user: 'Bia', idNum: '42', text: '!esquecer', criadoEm: String(Date.now()), msgId: 'y' });
  assert.deepEqual(orq.queue.items.map((it) => it.event.type), ['memoria']);
  orq.queue.stop();
  assert.equal(enfileirados.length, 0);

  // WELCOME_EVERY=0: nenhuma boas-vindas, nem de retorno
  const sem = montarOrq({ welcomeEvery: 0 });
  sem.orq.usarMemoria({ aoEntrar: () => ({ chave: 'k', vezes: 5 }), definirSala() {}, on() {} });
  sem.orq.queue.pausar();
  sem.tiktok.emit('join', { user: 'Caio', idNum: '9' });
  assert.equal(sem.orq.queue.size, 0);
  sem.orq.queue.stop();
});

test('orquestração: !esquecer cancela a saudação em preparo e a confirmação de !lembrar pendente', async () => {
  const preparos = [];
  const falas = [];
  const sessao = new SessaoLive({ cfg: { ...config, welcomeEvery: 1 } });
  const orq = criarOrquestracao({
    sessao,
    overlay: { broadcast() {}, atualizarConfig() {}, definirEstado() {} },
    obs: { celebrate() {}, showTemporary() {} },
    cfg: { ...config, welcomeEvery: 1 },
    opcoesFila: {
      _preparar: async (ev) => {
        await new Promise((r) => preparos.push(r));
        return { announcement: { type: ev.type, nome: ev.user, resultado: ev.resultado, chaveMemoria: ev.chaveMemoria }, audioFiles: [], duracoes: [] };
      },
      _tocar: async (a) => void falas.push(a.resultado || a.type),
    },
  });
  const tiktok = new EventEmitter();
  orq.ligarTikTok(tiktok);
  const m = Object.assign(new EventEmitter(), {
    aoEntrar: () => ({ chave: 'k1', vezes: 3 }),
    registrarPresenca() {},
    definirSala() {},
    tratarComando(c) {
      if (!c.text.startsWith('!')) return null;
      if (c.text === '!esquecer') this.emit('esquecido', 'k1');
      return { acao: c.text.slice(1), resultado: c.text === '!esquecer' ? 'esqueceu' : 'aderiu', chave: 'k1' };
    },
  });
  orq.usarMemoria(m);
  tiktok.emit('join', { user: 'Bia', idNum: '42' }); // "olha quem voltou" em preparo
  await escoar();
  assert.equal(orq.queue.estado, 'preparando');
  tiktok.emit('comment', { user: 'Bia', idNum: '42', text: '!lembrar' });
  tiktok.emit('comment', { user: 'Bia', idNum: '42', text: '!esquecer' });
  for (let i = 0; i < 5; i++) {
    preparos.shift()?.();
    await escoar();
  }
  assert.deepEqual(falas, ['esqueceu'], 'só a confirmação do último pedido é falada');
  orq.queue.stop();
});
