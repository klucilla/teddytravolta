// Montagem e conferência do OBS contra um OBS falso (em memória) que imita o de verdade no que
// importa: a troca de perfil e de coleção só acontece DEPOIS de o pedido responder.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { config } from '../src/config.js';
import { ALTURA, LARGURA, NOME_OBS, montar, planejar } from '../src/obs-montar.js';
import { checarCenas } from '../src/checar.js';

class ObsFalso {
  constructor({ atrasoMs = 20, transmitindo = false, gravando = false, camera = null, somGlobal = null } = {}) {
    Object.assign(this, { atrasoMs, transmitindo, gravando, camera, somGlobal });
    this.ids = new Map(); // o número de um item não muda quando ele troca de posição
    this.mudos = new Set();
    this.posicoes = {};
    this.perfis = { 'Meu perfil': { BaseCX: 1920, BaseCY: 1080, OutputCX: 1280, OutputCY: 720 } };
    this.perfil = 'Meu perfil';
    this.video = { ...this.perfis[this.perfil] };
    this.colecoes = { Minhas: { cenas: { Cena: [] }, fontes: {}, programa: 'Cena' } };
    this.colecao = 'Minhas';
    this.pedidos = [];
  }
  get c() {
    return this.colecoes[this.colecao];
  }
  depois(f) {
    setTimeout(f, this.atrasoMs);
  }
  usarPerfil(nome) {
    this.perfil = nome;
    this.video = { ...this.perfis[nome] };
  }
  async call(pedido, d = {}) {
    this.pedidos.push(pedido);
    const f = this[pedido];
    if (!f) throw new Error(`pedido inesperado: ${pedido}`);
    return structuredClone(f.call(this, d));
  }
  GetStreamStatus() { return { outputActive: this.transmitindo }; }
  GetRecordStatus() { return { outputActive: this.gravando }; }
  GetVirtualCamStatus() {
    if (this.camera === null) throw new Error('câmera virtual não instalada');
    return { outputActive: this.camera };
  }
  GetProfileList() { return { currentProfileName: this.perfil, profiles: Object.keys(this.perfis) }; }
  CreateProfile({ profileName }) {
    this.depois(() => {
      this.perfis[profileName] = { BaseCX: 1920, BaseCY: 1080, OutputCX: 1280, OutputCY: 720 };
      this.usarPerfil(profileName);
    });
  }
  SetCurrentProfile({ profileName }) { this.depois(() => this.usarPerfil(profileName)); }
  GetProfileParameter({ parameterName }) { return { parameterValue: String(this.perfis[this.perfil][parameterName]) }; }
  SetProfileParameter({ parameterName, parameterValue }) { this.perfis[this.perfil][parameterName] = Number(parameterValue); }
  GetVideoSettings() {
    const v = this.video;
    return { baseWidth: v.BaseCX, baseHeight: v.BaseCY, outputWidth: v.OutputCX, outputHeight: v.OutputCY };
  }
  GetSceneCollectionList() { return { currentSceneCollectionName: this.colecao, sceneCollections: Object.keys(this.colecoes) }; }
  CreateSceneCollection({ sceneCollectionName: nome }) {
    this.depois(() => {
      this.colecoes[nome] = { cenas: { Cena: [] }, fontes: {}, programa: 'Cena' };
      this.colecao = nome;
    });
  }
  SetCurrentSceneCollection({ sceneCollectionName }) { this.depois(() => (this.colecao = sceneCollectionName)); }
  GetSceneList() { return { currentProgramSceneName: this.c.programa, scenes: Object.keys(this.c.cenas).map((sceneName) => ({ sceneName })) }; }
  CreateScene({ sceneName }) { this.c.cenas[sceneName] = []; }
  RemoveScene({ sceneName }) { delete this.c.cenas[sceneName]; }
  SetCurrentProgramScene({ sceneName }) {
    if (!this.c.cenas[sceneName]) throw new Error('cena não existe');
    this.c.programa = sceneName;
  }
  GetInputList() { return { inputs: Object.entries(this.c.fontes).map(([inputName, f]) => ({ inputName, inputKind: f.tipo, unversionedInputKind: f.tipo })) }; }
  GetSpecialInputs() { return { desktop1: this.somGlobal, desktop2: null }; }
  id(cena, fonte) {
    const chave = `${cena}/${fonte}`;
    if (!this.ids.has(chave)) this.ids.set(chave, this.ids.size + 1);
    return this.ids.get(chave);
  }
  GetSceneItemList({ sceneName }) {
    return {
      sceneItems: this.c.cenas[sceneName].map((sourceName, i) => ({
        sourceName, sceneItemId: this.id(sceneName, sourceName), sceneItemIndex: i, sceneItemEnabled: true,
      })),
    };
  }
  SetSceneItemIndex({ sceneName, sceneItemId, sceneItemIndex }) {
    const itens = this.c.cenas[sceneName];
    const de = itens.findIndex((fonte) => this.id(sceneName, fonte) === sceneItemId);
    itens.splice(sceneItemIndex, 0, ...itens.splice(de, 1));
  }
  CreateInput({ sceneName, inputName, inputKind, inputSettings }) {
    if (this.c.fontes[inputName]) throw new Error('fonte já existe');
    this.c.fontes[inputName] = { tipo: inputKind, ajustes: inputSettings };
    return this.CreateSceneItem({ sceneName, sourceName: inputName });
  }
  CreateSceneItem({ sceneName, sourceName }) {
    this.c.cenas[sceneName].push(sourceName); // sempre na frente de tudo, como no OBS
    return { sceneItemId: this.id(sceneName, sourceName) };
  }
  SetInputVolume({ inputName, inputVolumeDb }) { this.c.fontes[inputName].volume = inputVolumeDb; }
  SetSceneItemTransform({ sceneName, sceneItemId, sceneItemTransform }) { this.posicoes[`${sceneName}/${sceneItemId}`] = sceneItemTransform.positionX; }
  SetInputSettings({ inputName, inputSettings }) { Object.assign(this.c.fontes[inputName].ajustes, inputSettings); }
  GetInputMute({ inputName }) { return { inputMuted: this.mudos.has(inputName) }; }
  GetInputSettings({ inputName }) { return { inputSettings: this.c.fontes[inputName].ajustes }; }
  GetStreamServiceSettings() { return { streamServiceSettings: {} }; }
}

const PLANO = {
  cenas: [
    { nome: 'danca_loop', video: 'C:/v/danca_loop.mp4' },
    { nome: 'fala', video: 'C:/v/fala.mp4' },
  ],
  musica: 'C:/m/trilha.mp3',
  overlayUrl: 'http://localhost:3000',
  cenaInicial: 'danca_loop',
};

test('monta perfil vertical e cenas completas sem mexer no perfil e na coleção do usuário', async () => {
  const obs = new ObsFalso();
  await montar(obs, PLANO);
  assert.deepEqual(obs.perfis['Meu perfil'], { BaseCX: 1920, BaseCY: 1080, OutputCX: 1280, OutputCY: 720 });
  assert.deepEqual(obs.colecoes.Minhas, { cenas: { Cena: [] }, fontes: {}, programa: 'Cena' });
  assert.equal(obs.perfil, NOME_OBS);
  assert.deepEqual([obs.video.BaseCX, obs.video.BaseCY], [LARGURA, ALTURA]);
  assert.deepEqual(obs.c.cenas, {
    danca_loop: ['som_do_pc', 'musica', 'video_danca_loop', 'overlay'],
    fala: ['som_do_pc', 'musica', 'video_fala', 'overlay'],
  });
  assert.equal(obs.c.programa, 'danca_loop');
  assert.equal(obs.c.fontes.musica.ajustes.restart_on_activate, false, 'a música não recomeça a cada cena');
  assert.ok(obs.c.fontes.musica.volume < 0, 'a música fica atrás da voz');
  for (const cena of ['danca_loop', 'fala']) {
    assert.ok(obs.posicoes[`${cena}/${obs.id(cena, 'musica')}`] >= LARGURA, 'a capa do MP3 fica fora do quadro');
  }
});

test('nunca usa SetVideoSettings (derruba o OBS 32.1.2)', async () => {
  const obs = new ObsFalso();
  await montar(obs, PLANO);
  assert.ok(!obs.pedidos.includes('SetVideoSettings'));
});

test('rodar de novo não muda nada e respeita o que foi ajustado à mão', async () => {
  const obs = new ObsFalso();
  await montar(obs, PLANO);
  obs.c.fontes.musica.volume = -25;
  const antes = structuredClone(obs.colecoes);
  assert.deepEqual(await montar(obs, PLANO), { feito: [], avisos: [] });
  assert.deepEqual(obs.colecoes, antes);
});

test('completa só o que falta', async () => {
  const obs = new ObsFalso();
  await montar(obs, PLANO);
  delete obs.c.cenas.fala;
  const { feito } = await montar(obs, PLANO);
  assert.ok(feito.includes('cena "fala" criada'));
  assert.deepEqual(obs.c.cenas.fala, ['som_do_pc', 'musica', 'video_fala', 'overlay']);
});

test('vídeo que faltava entra atrás do overlay (na frente, escondia os cards)', async () => {
  const obs = new ObsFalso();
  const semFala = { ...PLANO, cenas: [PLANO.cenas[0], { nome: 'fala', video: null }] };
  assert.match((await montar(obs, semFala)).avisos.join(), /fala.mp4/);
  obs.c.cenas.fala.push('logo_do_usuario'); // posto à mão na frente de tudo: continua lá
  await montar(obs, PLANO);
  assert.deepEqual(obs.c.cenas.fala, ['som_do_pc', 'musica', 'video_fala', 'overlay', 'logo_do_usuario']);
});

test('porta ou senha nova no .env chega à fonte do overlay que já existe', async () => {
  const obs = new ObsFalso();
  await montar(obs, PLANO);
  const plano = { ...PLANO, overlayUrl: 'http://localhost:3500/?token=nova' };
  const erros = async () => (await checarCenas(obs, plano, () => true)).filter((x) => x.nivel === 'erro').map((x) => x.texto).join();
  assert.match(await erros(), /porta e a senha/);
  assert.doesNotMatch(await erros(), /nova/, 'a senha não aparece na tela');
  assert.equal((await montar(obs, plano)).feito.length, 1);
  assert.equal(obs.c.fontes.overlay.ajustes.url, plano.overlayUrl);
  assert.equal(await erros(), '');
  assert.deepEqual((await montar(obs, plano)).feito, []);
});

test('perfil do Teddy sem a resolução gravada é corrigido, mesmo com o vídeo ativo já vertical', async () => {
  const obs = new ObsFalso();
  await montar(obs, PLANO);
  obs.perfis[NOME_OBS] = { BaseCX: 1920, BaseCY: 1080, OutputCX: 1280, OutputCY: 720 };
  await montar(obs, PLANO);
  assert.deepEqual(obs.perfis[NOME_OBS], { BaseCX: LARGURA, BaseCY: ALTURA, OutputCX: LARGURA, OutputCY: ALTURA });
});

test('OBS que recusa pedidos no meio da troca é esperado, não abandonado', async () => {
  const obs = new ObsFalso();
  let recusas = 2;
  const normal = obs.GetSceneCollectionList;
  obs.GetSceneCollectionList = function () {
    if (this.colecoes[NOME_OBS] && recusas-- > 0) throw new Error('OBS is not ready');
    return normal.call(this);
  };
  await montar(obs, PLANO);
  assert.equal(obs.colecao, NOME_OBS);
});

test('cena que o usuário acrescentou à coleção do Teddy não é apagada', async () => {
  const obs = new ObsFalso();
  await montar(obs, PLANO);
  obs.c.cenas.intervalo = ['camera'];
  await montar(obs, PLANO);
  assert.deepEqual(obs.c.cenas.intervalo, ['camera']);
});

test('com o som do computador já global, não captura de novo (dobraria a voz)', async () => {
  const obs = new ObsFalso({ somGlobal: 'Áudio do desktop' });
  await montar(obs, PLANO);
  assert.equal(obs.c.fontes.som_do_pc, undefined);
});

test('recusa montar com a live no ar, gravando ou com a câmera virtual ligada', async () => {
  for (const [estado, motivo] of /** @type {[any, RegExp][]} */ ([[{ transmitindo: true }, /transmitindo/], [{ gravando: true }, /gravando/], [{ camera: true }, /câmera virtual/]])) {
    const obs = new ObsFalso(estado);
    await assert.rejects(montar(obs, PLANO), motivo);
    assert.ok(!obs.pedidos.some((p) => /^(Create|Set|Remove)/.test(p)));
  }
});

test('plano: vídeo pelo nome da cena, com o do papel como segunda opção; trilha não é a vinheta', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'teddy-obs-'));
  try {
    for (const f of ['danca_loop.mp4', 'fala.mp4']) fs.writeFileSync(path.join(dir, f), 'x');
    fs.writeFileSync(path.join(dir, 'jingle.mp3'), 'x'.repeat(50));
    fs.writeFileSync(path.join(dir, 'trilha.mp3'), 'x'.repeat(20));
    const cfg = {
      ...config,
      jingleFile: path.join(dir, 'jingle.mp3'),
      overlayToken: 'a b',
      overlayPort: 3000,
      obs: { ...config.obs, danceScenes: ['danca_loop'], sceneDance: 'danca_loop', sceneCelebration: 'comemoracao', sceneTalk: 'conversa', sceneShare: '', sceneWelcome: '', sceneMoonwalk: 'danca_loop' },
    };
    const plano = planejar(cfg, { videosDir: dir, musicaDir: dir });
    assert.deepEqual(plano.cenas.map((c) => [c.nome, c.video && path.basename(c.video)]), [
      ['danca_loop', 'danca_loop.mp4'],
      ['comemoracao', null],
      ['conversa', 'fala.mp4'],
    ]);
    assert.equal(path.basename(plano.musica), 'trilha.mp3');
    assert.equal(plano.overlayUrl, 'http://localhost:3000/?token=a%20b');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('conferência: aprova o que foi montado e aponta cena faltando, vídeo sumido e OBS deitado', async () => {
  const obs = new ObsFalso();
  await montar(obs, PLANO);
  const erros = (r) => r.filter((x) => x.nivel === 'erro').map((x) => x.texto);
  assert.deepEqual(erros(await checarCenas(obs, PLANO, () => true)), []);
  assert.match(erros(await checarCenas(obs, PLANO, (f) => !f.includes('fala'))).join(), /fala.*arquivo sumiu/);
  delete obs.c.cenas.fala;
  assert.match(erros(await checarCenas(obs, PLANO, () => true)).join(), /não existem no OBS: fala/);
  obs.usarPerfil('Meu perfil');
  assert.match(erros(await checarCenas(obs, PLANO, () => true)).join(), /1920x1080/);
});

test('conferência: vídeo na frente do overlay, navegador de outra coisa e cena sem voz são erro', async () => {
  const obs = new ObsFalso();
  await montar(obs, PLANO);
  const erros = async () => (await checarCenas(obs, PLANO, () => true)).filter((x) => x.nivel === 'erro').map((x) => x.texto).join();
  const { fala } = obs.c.cenas;
  fala.push(...fala.splice(fala.indexOf('video_fala'), 1));
  assert.match(await erros(), /cena "fala": o vídeo está na frente do overlay/);
  obs.c.cenas.fala = ['som_do_pc', 'video_fala', 'alertas'];
  obs.c.fontes.alertas = { tipo: 'browser_source', ajustes: { url: 'https://exemplo.com/alertas' } };
  assert.match(await erros(), /cena "fala": a fonte Navegador não usa a porta/);
  obs.c.cenas.fala = ['musica', 'video_fala', 'overlay'];
  assert.match(await erros(), /sem voz: fala/);
  obs.c.cenas.fala = ['som_do_pc', 'video_fala', 'overlay'];
  assert.equal(await erros(), '');
  obs.mudos.add('som_do_pc');
  assert.match(await erros(), /está muda/);
  obs.somGlobal = 'Áudio do desktop';
  assert.equal(await erros(), '', 'o dispositivo global leva a voz a todas as cenas');
});
