// Central de cortes: só destaques de verdade, sem nomes, só com o OBS gravando (nunca
// inicia a gravação), e as contas do recorte.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { mock, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  destaquesDoVideo,
  criarCortes,
  escolherGravacao,
  inicioDoVideo,
  janelasDeCorte,
  legendaDoCorte,
  lerDestaques,
  nomeDoCorte,
  rotuloDoDestaque,
} from '../src/cortes.js';
import { ObsController } from '../src/obs.js';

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

// ---------- gravação pausada, parada e retomada ----------

const MIN = 60_000;

// OBS falso com uma gravação de verdade: o tempo gravado anda com o relógio, menos na pausa.
// `inativaNaPausa`: alguns status podem vir como "não ativa, mas pausada".
function obsGravando(relogio, { inativaNaPausa = false } = {}) {
  const obs = new EventEmitter();
  const g = { ativa: false, pausada: false, ms: 0, desde: 0 };
  const andar = () => {
    if (g.ativa && !g.pausada) g.ms += relogio.t - g.desde;
    g.desde = relogio.t;
  };
  const avisar = (estado, ativa) =>
    obs.emit('RecordStateChanged', { outputActive: ativa, outputState: `OBS_WEBSOCKET_OUTPUT_${estado}`, outputPath: null });
  return Object.assign(obs, {
    connect: async () => {},
    disconnect: async () => {},
    call: async (pedido) => {
      andar();
      if (pedido === 'GetCurrentProgramScene') return { currentProgramSceneName: 'danca_loop' };
      if (pedido === 'GetRecordStatus') {
        return { outputActive: g.ativa && !(inativaNaPausa && g.pausada), outputPaused: g.pausada, outputDuration: g.ms };
      }
      return {};
    },
    iniciar: () => (Object.assign(g, { ativa: true, pausada: false, ms: 0, desde: relogio.t }), avisar('STARTED', true)),
    pausar: () => (andar(), (g.pausada = true), avisar('PAUSED', false)),
    retomar: () => (andar(), (g.pausada = false), avisar('RESUMED', true)),
    parar: () => (Object.assign(g, { ativa: false, pausada: false, ms: 0 }), avisar('STOPPED', false)),
  });
}

async function comObs(fn, opcoes) {
  const relogio = { get t() { return Date.now(); } };
  mock.timers.enable({ apis: ['Date', 'setTimeout', 'setInterval'], now: 1_766_246_400_000 });
  const obs = obsGravando(relogio, opcoes);
  const controle = new ObsController({ obs });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'teddy-gravacao-'));
  const orq = { eventos: new EventEmitter() };
  const cortes = criarCortes({ orq, obs: controle, dir, log: () => {} });
  const marcar = async (count) => {
    orq.eventos.emit('anuncio', { type: 'milestone', count });
    await cortes.pendentes();
  };
  const ler = async () => {
    const listas = await Promise.all(fs.readdirSync(dir).map((n) => lerDestaques(path.join(dir, n))));
    return listas.flat();
  };
  try {
    await controle.connect();
    await fn({ obs, controle, marcar, ler, avancar: (ms) => mock.timers.tick(ms) });
  } finally {
    await cortes.parar();
    await controle.stop();
    mock.timers.reset();
    fs.rmSync(dir, { recursive: true, force: true });
  }
}
const rotulos = (lista) => lista.map((d) => d.rotulo);

test('gravação pausada no meio: os destaques de antes e de depois continuam na mesma gravação', () =>
  comObs(async ({ obs, marcar, ler, avancar }) => {
    const inicio = Date.now();
    obs.iniciar();
    avancar(2 * MIN);
    await marcar(10);
    avancar(MIN);
    obs.pausar();
    avancar(20 * MIN); // intervalo
    obs.retomar();
    avancar(MIN);
    await marcar(20);
    const lista = await ler();
    assert.deepEqual(rotulos(escolherGravacao(lista, inicio)), ['10 na pista', '20 na pista']);
    assert.deepEqual(lista.map((d) => d.offsetMs), [2 * MIN, 4 * MIN], 'tempo do vídeo, sem contar a pausa');
  }));

test('destaque tentado DURANTE a pausa não faz o Teddy perder a gravação de vista', async () => {
  for (const inativaNaPausa of [false, true]) {
    await comObs(async ({ obs, marcar, ler, avancar }) => {
      const inicio = Date.now();
      obs.iniciar();
      avancar(MIN);
      await marcar(10);
      obs.pausar();
      avancar(20 * MIN);
      await marcar(20); // perdido (pausada), mas consulta o status
      avancar(20 * MIN);
      obs.retomar();
      avancar(MIN);
      await marcar(30);
      assert.deepEqual(rotulos(escolherGravacao(await ler(), inicio)), ['10 na pista', '30 na pista'], `inativaNaPausa=${inativaNaPausa}`);
    }, { inativaNaPausa });
  }
});

test('parar e gravar de novo é outra gravação, mesmo com início próximo', () =>
  comObs(async ({ obs, marcar, ler, avancar }) => {
    obs.iniciar();
    avancar(3000);
    await marcar(10);
    obs.parar(); // gravou errado: recomeçou 1 s depois
    avancar(1000);
    const segunda = Date.now();
    obs.iniciar();
    avancar(21_000);
    await marcar(20);
    assert.deepEqual(rotulos(escolherGravacao(await ler(), segunda)), ['20 na pista']);
  }));

test('Teddy ligado com a gravação já em andamento: a pausa também não separa os destaques', () =>
  comObs(async ({ obs, marcar, ler, avancar }) => {
    obs.removeAllListeners('RecordStateChanged'); // o início (e tudo mais) não foi visto
    const inicio = Date.now();
    obs.iniciar();
    avancar(MIN);
    await marcar(10);
    obs.pausar();
    avancar(20 * MIN);
    obs.retomar();
    avancar(MIN);
    await marcar(20);
    assert.deepEqual(rotulos(escolherGravacao(await ler(), inicio)), ['10 na pista', '20 na pista']);
  }));

test('OBS caiu e voltou: a gravação que continuou é a mesma; a que recomeçou, não', async () => {
  for (const [trocou, esperado] of [[false, ['10 na pista', '20 na pista']], [true, ['20 na pista']]]) {
    await comObs(async ({ obs, controle, marcar, ler, avancar }) => {
      let inicio = Date.now();
      obs.iniciar();
      avancar(MIN);
      await marcar(10);
      const ouvintes = obs.listeners('RecordStateChanged');
      obs.removeAllListeners('RecordStateChanged'); // sem conexão, nenhum evento chega
      obs.emit('ConnectionClosed');
      avancar(1000);
      if (trocou) {
        obs.parar();
        inicio = Date.now();
        obs.iniciar();
      }
      avancar(5000); // reconexão
      for (const f of ouvintes) obs.on('RecordStateChanged', f);
      await new Promise((r) => setImmediate(r));
      if (!controle.connected) await controle.connect();
      avancar(5 * MIN); // mais tempo gravado que antes da queda: a duração sozinha não denuncia
      await marcar(20);
      assert.deepEqual(rotulos(escolherGravacao(await ler(), inicio)), esperado, `trocou=${trocou}`);
    });
  }
});

test('Teddy reiniciado no meio da gravação: o id deduzido não prova que é outra', () =>
  comObs(async ({ obs, controle, marcar, ler, avancar }) => {
    obs.iniciar();
    avancar(2 * MIN);
    await marcar(10);
    const visto = (await controle.statusGravacao()).gravacao;
    // O Teddy reiniciado não viu o início: o id dele é deduzido
    controle.gravacao = null;
    obs.pausar();
    avancar(60 * MIN);
    obs.retomar();
    avancar(MIN);
    await marcar(20);
    const lista = await ler();
    assert.notEqual(lista[1].gravacao, visto);
    assert.equal(escolherGravacao(lista, Date.now()).length, 1, 'sozinho, na dúvida separa');
    assert.equal(escolherGravacao(lista, Date.now(), { arquivoIndicado: true }).length, 2, 'indicado à mão, usa todos');
    // Já um início visto pelo evento prova que é outra, mesmo com o arquivo indicado
    obs.parar();
    avancar(1000);
    obs.iniciar();
    avancar(10 * MIN);
    await marcar(30);
    assert.deepEqual(rotulos(escolherGravacao(await ler(), Date.now(), { arquivoIndicado: true })), ['30 na pista']);
  }));

// Registros antigos (sem identificador): o início era deduzido do relógio, e cada pausa o
// empurrava para a frente.
const antigo = (minuto, offsetMin, rotulo, base = 1_766_246_400_000) => {
  const quando = base + minuto * MIN;
  return { quando: new Date(quando).toISOString(), gravacaoInicio: quando - offsetMin * MIN, offsetMs: offsetMin * MIN, tipo: 'gift', rotulo };
};
const BASE = 1_766_246_400_000;

test('arquivo antigo: a pausa não separa quando dá para provar que era a mesma gravação', () => {
  // 'c' tem 40 min gravados 25 min depois de 'b': a gravação já rodava em 'b'. O início
  // deduzido dele, porém, está 15 min à frente do de 'a' e 'b'.
  const lista = [antigo(10, 10, 'a'), antigo(30, 30, 'b'), antigo(55, 40, 'c')];
  assert.deepEqual(rotulos(escolherGravacao(lista, BASE)), ['a', 'b', 'c']);
  // Outra gravação na mesma noite continua separada
  const outra = [...lista, antigo(120, 5, 'd'), antigo(130, 15, 'e')];
  assert.deepEqual(rotulos(escolherGravacao(outra, BASE)), ['a', 'b', 'c']);
  assert.deepEqual(rotulos(escolherGravacao(outra, BASE + 115 * MIN)), ['d', 'e']);
});

test('na dúvida, o arquivo antigo separa; com o arquivo indicado à mão, usa todos', () => {
  // Pausa de 1 h logo no começo: pela conta, tanto pode ser a mesma gravação quanto outra
  const lista = [antigo(2, 2, 'a'), antigo(65, 5, 'b')];
  assert.deepEqual(rotulos(escolherGravacao(lista, BASE)), ['a']);
  assert.deepEqual(rotulos(escolherGravacao(lista, BASE + 999 * MIN, { arquivoIndicado: true })), ['a', 'b']);
  // O tempo gravado andou para trás: com certeza são duas gravações, mesmo indicando à mão
  const duas = [...lista, antigo(90, 1, 'c')];
  assert.deepEqual(rotulos(escolherGravacao(duas, BASE + 89 * MIN, { arquivoIndicado: true })), ['c']);
});

test('início do vídeo: arquivo convertido ou copiado depois não engana a escolha', () => {
  const h = 60 * MIN;
  // Original do OBS, com 30 min de pausa: vale a criação
  assert.equal(inicioDoVideo({ birthtimeMs: BASE, mtimeMs: BASE + 2.5 * h }, 2 * h), BASE);
  // Conversão automática para MP4 ao parar: criado no FIM da gravação
  assert.equal(inicioDoVideo({ birthtimeMs: BASE + 2 * h, mtimeMs: BASE + 2 * h }, 2 * h), BASE);
  // Copiado no dia seguinte: a criação é a da cópia, a modificação é a original
  assert.equal(inicioDoVideo({ birthtimeMs: BASE + 24 * h, mtimeMs: BASE + 2 * h }, 2 * h), BASE);
  // Sem a duração (ffprobe ausente)
  assert.equal(inicioDoVideo({ birthtimeMs: BASE, mtimeMs: BASE + h }, null), BASE);
});

// ---------- npm run cortes ----------

const CLI = fileURLToPath(new URL('../src/cortes-cli.js', import.meta.url));

// Roda o comando com um "vídeo" que não é vídeo: a seleção e os avisos não dependem do ffmpeg
function rodarCli(registros, argumentos = [], { indicar = true } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'teddy-cli-'));
  try {
    const pasta = path.join(dir, 'cortes');
    fs.mkdirSync(pasta);
    const arquivo = path.join(pasta, 'destaques-2025-12-20.jsonl');
    fs.writeFileSync(arquivo, registros.map((r) => (typeof r === 'string' ? r : JSON.stringify(r))).join('\n'));
    const video = path.join(dir, 'live.mp4');
    fs.writeFileSync(video, 'isto não é um vídeo');
    const r = spawnSync(process.execPath, [CLI, video, ...(indicar ? ['--destaques', arquivo] : []), ...argumentos], {
      env: { ...process.env, TEDDY_DADOS_DIR: dir },
      encoding: 'utf8',
      timeout: 30_000,
    });
    return { saida: r.stdout + r.stderr, codigo: r.status };
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

test('npm run cortes --destaques: usa todos os da gravação e diz quantos ficaram de fora e por quê', () => {
  const agora = Date.now();
  const min = (n) => Math.round((n * MIN + agora - BASE) / MIN); // minutos a partir de agora
  // Uma gravação só (com pausa longa): usa os dois, sem aviso
  const uma = rodarCli([antigo(min(-300), 2, 'a'), antigo(min(-200), 9, 'b')]);
  assert.match(uma.saida, /2 corte\(s\) de 2 destaque\(s\)/);
  assert.doesNotMatch(uma.saida, /de fora/);
  // Duas gravações e uma linha cortada
  const duas = rodarCli([antigo(min(-300), 90, 'a'), antigo(min(-290), 100, 'b'), antigo(min(-5), 4, 'c'), '{"quando":"2025']);
  assert.match(duas.saida, /1 corte\(s\) de 1 destaque\(s\)/);
  assert.match(duas.saida, /3 destaque\(s\) de fora/);
  assert.match(duas.saida, /2 de outra gravação/);
  assert.match(duas.saida, /1 com a linha estragada/);
});

test('npm run cortes sem --destaques: não corta com os destaques de uma live de outro dia', () => {
  const min = Math.round((Date.now() - BASE) / MIN);
  const r = rodarCli([antigo(min - 7 * 24 * 60, 5, 'a')], [], { indicar: false });
  assert.match(r.saida, /Nenhum destaque encontrado/);
  assert.match(r.saida, /1 de outra gravação/);
  assert.equal(r.codigo, 0);
  const hoje = rodarCli([antigo(min - 7 * 24 * 60, 5, 'a'), antigo(min, 5, 'b')], [], { indicar: false });
  assert.match(hoje.saida, /1 corte\(s\) de 1 destaque\(s\)/);
});

test('npm run cortes: opção inválida é recusada em vez de cortar errado', () => {
  for (const args of [['--antes', 'abc'], ['--depois', '-3'], ['--antes', '0', '--depois', '0'], ['--saida'], ['--antess', '10']]) {
    const r = rodarCli([antigo(0, 1, 'a')], args);
    assert.equal(r.codigo, 1, `${args.join(' ')}: ${r.saida}`);
    assert.doesNotMatch(r.saida, /corte\(s\)/);
  }
});

test('vídeo original do OBS: só valem os destaques marcados enquanto ele era gravado', () => {
  const T = 1_766_246_400_000;
  const min = (n) => n * 60_000;
  const marcado = (aos, rotulo, inicio = T) => ({ quando: new Date(inicio + min(aos)).toISOString(), gravacaoInicio: inicio, offsetMs: min(aos), rotulo, tipo: 'gift' });
  const lista = [marcado(10, 'a'), marcado(25, 'b'), marcado(40, 'c')];
  const arquivo = (de, ate) => ({ birthtimeMs: T + min(de), mtimeMs: T + min(ate) });
  const tempos = (r) => r.destaques.map((d) => [d.rotulo, d.offsetMs / 60_000]);

  // Gravação seguinte da mesma noite, sem nenhum destaque: era cortada nos momentos da primeira
  const semNada = destaquesDoVideo(lista, arquivo(65, 125), min(60));
  assert.deepEqual([semNada.destaques, semNada.outras.length], [[], 1]);

  // Gravação dividida pelo OBS a cada 30 min: cada arquivo com os seus, no tempo dele
  const primeiro = destaquesDoVideo(lista, arquivo(0, 30), min(30));
  assert.deepEqual([tempos(primeiro), primeiro.foraDoTrecho], [[['a', 10], ['b', 25]], 1]);
  const segundo = destaquesDoVideo(lista, arquivo(30, 60), min(30));
  assert.deepEqual([tempos(segundo), segundo.foraDoTrecho], [[['c', 10]], 2]);

  // Com pausa, o original continua no tempo do OBS (30 min gravados em 50 de relógio)
  const pausado = [marcado(10, 'a'), { ...marcado(40, 'b'), offsetMs: min(20), gravacaoInicio: T + min(20), gravacao: 'inicio-1' }];
  pausado[0].gravacao = 'inicio-1';
  assert.deepEqual(tempos(destaquesDoVideo(pausado, arquivo(0, 50), min(30))), [['a', 10], ['b', 20]]);

  // Cópia: a criação não é o começo; vale a gravação mais próxima, sem mexer no tempo
  const copia = { birthtimeMs: T + min(600), mtimeMs: T + min(50) };
  assert.deepEqual(tempos(destaquesDoVideo(pausado, copia, min(30))), [['a', 10], ['b', 20]]);
});
