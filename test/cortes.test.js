// Central de cortes: só destaques de verdade, sem nomes, só com o OBS gravando (nunca
// inicia a gravação), e as contas do recorte.
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import {
  criarCortes,
  escolherGravacao,
  janelasDeCorte,
  legendaDoCorte,
  lerDestaques,
  nomeDoCorte,
  rotuloDoDestaque,
} from '../src/cortes.js';

test('destaque: presentão, vencedor, meta, marco e likes; nunca nomes nem falas pessoais', () => {
  assert.equal(rotuloDoDestaque({ type: 'gift', big: true, giftName: 'Galáxia', coins: 1000, nome: 'Ana' }), 'Presentão: Galáxia (1000 coins)');
  assert.equal(rotuloDoDestaque({ type: 'gift', big: false, giftName: 'Rosa', coins: 1 }), null);
  assert.equal(rotuloDoDestaque({ type: 'challenge_win', nome: 'Ana' }), 'Vencedor do desafio-relâmpago');
  assert.equal(rotuloDoDestaque({ type: 'milestone', count: 50 }), '50 na pista');
  assert.equal(rotuloDoDestaque({ type: 'comment', nome: 'Ana', commentText: 'oi' }), null);
  assert.equal(rotuloDoDestaque({ type: 'retorno', privado: true, nome: 'Ana' }), null);
});

function montar(status) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'teddy-cortes-'));
  const relogio = { t: 1_766_246_400_000 };
  const chamadas = { status: 0, capitulos: [], iniciar: 0 };
  const obs = {
    statusGravacao: async () => (chamadas.status++, status()),
    marcarCapitulo: async (n) => (chamadas.capitulos.push(n), true),
    // Se a central tentasse iniciar a gravação, apareceria aqui
    iniciarGravacao: async () => chamadas.iniciar++,
  };
  const orq = { eventos: new EventEmitter() };
  const linhas = [];
  const cortes = criarCortes({ orq, obs, dir, agora: () => relogio.t, log: (_a, m) => linhas.push(m) });
  return { dir, relogio, chamadas, orq, cortes, linhas };
}

test('com o OBS gravando: marca o instante da gravação, capítulo e arquivo sem nomes', async () => {
  const { dir, orq, cortes, chamadas } = montar(() => ({ ativa: true, pausada: false, duracaoMs: 125_000 }));
  try {
    orq.eventos.emit('anuncio', { type: 'gift', big: true, giftName: 'Leão', coins: 500, nome: 'NomeSecreto' });
    await cortes.pendentes();
    const [arquivo] = fs.readdirSync(dir);
    assert.match(arquivo, /^destaques-\d{4}-\d{2}-\d{2}\.jsonl$/);
    const [d] = await lerDestaques(path.join(dir, arquivo));
    assert.equal(d.offsetMs, 125_000);
    assert.equal(d.tipo, 'gift');
    assert.ok(!fs.readFileSync(path.join(dir, arquivo), 'utf8').includes('NomeSecreto'), 'nada de nomes no arquivo');
    assert.deepEqual(chamadas.capitulos, ['Presentão: Leão (500 coins)']);
    assert.equal(chamadas.iniciar, 0, 'nunca inicia a gravação');
    assert.equal(cortes.estado().marcados, 1);
  } finally {
    await cortes.parar();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('sem gravação (ou pausada): não marca, conta como perdido e avisa uma vez', async () => {
  let estado = { ativa: false, pausada: false, duracaoMs: 0 };
  const { dir, orq, cortes, relogio, linhas } = montar(() => estado);
  try {
    orq.eventos.emit('anuncio', { type: 'meta' });
    relogio.t += 30_000;
    orq.eventos.emit('anuncio', { type: 'challenge_win' });
    estado = { ativa: true, pausada: true, duracaoMs: 10_000 };
    relogio.t += 30_000;
    orq.eventos.emit('anuncio', { type: 'milestone', count: 30 });
    await cortes.pendentes();
    assert.equal(fs.readdirSync(dir).length, 0);
    assert.equal(cortes.estado().perdidos, 3);
    assert.equal(linhas.filter((l) => /destaque não marcado/.test(l)).length, 1, 'avisa uma vez (não enche o console)');
  } finally {
    await cortes.parar();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('dois destaques iguais em 20 s viram um só', async () => {
  const { dir, orq, cortes, relogio } = montar(() => ({ ativa: true, pausada: false, duracaoMs: 1000 }));
  try {
    orq.eventos.emit('anuncio', { type: 'likes' });
    relogio.t += 5000;
    orq.eventos.emit('anuncio', { type: 'likes' });
    await cortes.pendentes();
    assert.equal(cortes.estado().marcados, 1);
  } finally {
    await cortes.parar();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('recorte: janelas dentro do vídeo; as que se encostam viram uma', () => {
  const d = (offsetMs, tipo = 'gift') => ({ offsetMs, tipo, rotulo: `r${offsetMs}`, gravacaoInicio: 0 });
  const j = janelasDeCorte([d(5000), d(60_000), d(70_000, 'meta'), d(500_000)], {
    antesMs: 15_000, depoisMs: 12_000, duracaoMs: 300_000,
  });
  assert.deepEqual(j.map((x) => [x.inicioMs, x.fimMs]), [[0, 17_000], [45_000, 82_000]]);
  assert.deepEqual(j[1].tipos, ['gift', 'meta']);
});

test('recorte: escolhe os destaques da gravação que começou mais perto do arquivo', () => {
  const live1 = 1_000_000;
  const live2 = 9_000_000;
  const lista = [
    { gravacaoInicio: live1, offsetMs: 100, tipo: 'gift', rotulo: 'a' },
    { gravacaoInicio: live1 + 800, offsetMs: 900, tipo: 'meta', rotulo: 'b' }, // mesma gravação (folga)
    { gravacaoInicio: live2, offsetMs: 50, tipo: 'likes', rotulo: 'c' },
  ];
  assert.deepEqual(escolherGravacao(lista, live1 + 2000).map((x) => x.rotulo), ['a', 'b']);
  assert.deepEqual(escolherGravacao(lista, live2 - 3000).map((x) => x.rotulo), ['c']);
});

test('legenda e nome do arquivo do corte', () => {
  assert.match(legendaDoCorte(['likes', 'gift']), /presentão.*#teddytravolta/);
  assert.equal(nomeDoCorte(3, 'Presentão: Galáxia (1000 coins)'), '03-presentao-galaxia-1000-coins.mp4');
});

test('integração: anúncios reais da orquestração viram destaques com rótulo certo', async () => {
  const { criarOrquestracao } = await import('../src/orquestracao.js');
  const { SessaoLive } = await import('../src/sessao.js');
  const { buildAnnouncement } = await import('../src/frases.js');
  const { config } = await import('../src/config.js');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'teddy-cortes-int-'));
  const sessao = new SessaoLive();
  const obs = {
    celebrate() {},
    showTemporary() {},
    statusGravacao: async () => ({ ativa: true, pausada: false, duracaoMs: 60_000 }),
    marcarCapitulo: async () => true,
  };
  const orq = criarOrquestracao({
    sessao,
    overlay: { broadcast() {}, atualizarConfig() {}, definirEstado() {} },
    obs,
    // Anúncio montado pelo construtor real de frases (como o ensaio --seco), sem voz
    opcoesFila: {
      _preparar: async (ev) => {
        const a = buildAnnouncement(ev);
        return a ? { announcement: a, audioFiles: [], duracoes: [] } : null;
      },
      _tocar: () => Promise.resolve(),
    },
  });
  const cortes = criarCortes({ orq, obs, dir, log: () => {} });
  const tiktok = new EventEmitter();
  orq.ligarTikTok(tiktok);
  tiktok.emit('connected', { mode: 'simulator', roomId: 's', novaSala: true, primeira: true });
  try {
    tiktok.emit('gift', { user: 'Bia', giftName: 'Leão', coins: config.bigGiftCoins, repeatCount: 1 });
    tiktok.emit('milestone', { count: 50 });
    for (let i = 0; i < 50 && cortes.estado().marcados < 2; i++) {
      await new Promise((r) => setTimeout(r, 10));
      await cortes.pendentes();
    }
    const [arquivo] = fs.readdirSync(dir);
    const rotulos = (await lerDestaques(path.join(dir, arquivo))).map((d) => d.rotulo);
    assert.deepEqual(rotulos.sort(), ['50 na pista', `Presentão: Leão (${config.bigGiftCoins} coins)`].sort());
  } finally {
    await cortes.parar();
    orq.queue.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('aviso diz o motivo: OBS desconectado, gravação pausada ou sem gravação', async () => {
  for (const [status, motivo] of [
    [null, /não está conectado/],
    [{ ativa: true, pausada: true, duracaoMs: 1 }, /pausada/],
    [{ ativa: false, pausada: false, duracaoMs: 0 }, /não está gravando/],
  ]) {
    const { dir, orq, cortes, linhas } = montar(() => status);
    try {
      orq.eventos.emit('anuncio', { type: 'meta' });
      await cortes.pendentes();
      assert.match(linhas[0], motivo);
    } finally {
      await cortes.parar();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});
