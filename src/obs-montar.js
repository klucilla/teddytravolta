// Monta o OBS para a live: npm run obs:montar
// Cria um perfil vertical (1080x1920) e uma coleção de cenas próprios do Teddy, com o vídeo
// de cada cena, o overlay, a música e o som do computador (a voz). Não mexe nos perfis e
// coleções que já existem, e pode rodar de novo: só completa o que faltar, sem desfazer
// volume, posição ou fontes que você ajustou à mão.
import fs from 'node:fs';
import path from 'node:path';
import OBSWebSocket from 'obs-websocket-js';
import { config, ROOT_DIR, log } from './config.js';

export const NOME_OBS = 'Teddy Travolta';
export const LARGURA = 1080;
export const ALTURA = 1920;
const VIDEOS_DIR = path.join(ROOT_DIR, 'assets', 'videos');
const MUSICA_DIR = path.join(ROOT_DIR, 'assets', 'musica');
const VOLUME_MUSICA_DB = -18; // a trilha fica atrás da voz do Teddy
const PRAZO_MS = 15000; // criar coleção e perfil recarrega o OBS; é mais lento que trocar de cena

/** Chamada ao OBS com prazo: um OBS travado (caixa de diálogo aberta) não prende o comando. */
export function chamar(obs, pedido, dados, prazoMs = PRAZO_MS) {
  let timer;
  const limite = new Promise((_, rejeitar) => {
    timer = setTimeout(() => rejeitar(new Error(`o OBS não respondeu a ${pedido} em ${prazoMs / 1000}s`)), prazoMs);
  });
  return Promise.race([Promise.resolve(obs.call(pedido, dados)).finally(() => clearTimeout(timer)), limite]);
}

/** A fonte Navegador aponta para o overlay do .env? Compara só a porta e a senha. */
export function apontaParaOverlay(url, esperada) {
  try {
    const [a, b] = [new URL(url), new URL(esperada)];
    return a.port === b.port && a.searchParams.get('token') === b.searchParams.get('token');
  } catch {
    return false; // vazia ou inválida
  }
}

// O OBS guarda caminhos com "/" também no Windows
const paraObs = (arquivo) => arquivo.replaceAll('\\', '/');

/**
 * O que montar, a partir do .env e das mídias. O vídeo de cada cena é assets/videos/<cena>.mp4;
 * se a cena foi renomeada no .env, vale o vídeo do papel dela (comemoracao.mp4, fala.mp4...).
 */
export function planejar(cfg = config, { videosDir = VIDEOS_DIR, musicaDir = MUSICA_DIR } = {}) {
  const papeis = [
    ...cfg.obs.danceScenes.map((cena) => [cena, 'danca_loop']),
    [cfg.obs.sceneCelebration, 'comemoracao'],
    [cfg.obs.sceneTalk, 'fala'],
    [cfg.obs.sceneShare, 'bar'],
    [cfg.obs.sceneWelcome, 'boasvindas'],
    [cfg.obs.sceneMoonwalk, 'moonwalk'],
  ];
  const cenas = new Map();
  for (const [cena, papel] of papeis) {
    if (!cena || cenas.has(cena)) continue; // vazia = desativada; moonwalk também está no rodízio
    const video = [cena, papel]
      .map((nome) => path.join(videosDir, `${path.basename(nome)}.mp4`))
      .find((arquivo) => fs.existsSync(arquivo));
    cenas.set(cena, video ? paraObs(video) : null);
  }
  // Trilha: o maior áudio da pasta que não seja a vinheta (a vinheta quem toca é o Teddy)
  let musica = null;
  if (fs.existsSync(musicaDir)) {
    const vinheta = cfg.jingleFile ? path.basename(cfg.jingleFile).toLowerCase() : 'jingle.mp3';
    const trilhas = fs
      .readdirSync(musicaDir)
      .filter((f) => /\.(mp3|m4a|ogg|wav|flac)$/i.test(f) && f.toLowerCase() !== vinheta)
      .map((f) => ({ arquivo: path.join(musicaDir, f), bytes: fs.statSync(path.join(musicaDir, f)).size }))
      .sort((a, b) => b.bytes - a.bytes);
    if (trilhas.length > 0) musica = paraObs(trilhas[0].arquivo);
  }
  const senha = cfg.overlayToken ? `/?token=${encodeURIComponent(cfg.overlayToken)}` : '';
  return {
    cenas: [...cenas].map(([nome, video]) => ({ nome, video })),
    musica,
    overlayUrl: `http://localhost:${cfg.overlayPort}${senha}`,
    cenaInicial: cfg.obs.sceneDance,
  };
}

const dormir = (ms) => new Promise((ok) => setTimeout(ok, ms));

// O OBS responde ao pedido ANTES de terminar a troca de perfil ou de coleção. Seguir direto
// gravava a resolução no perfil anterior, ou seja, no do usuário: espera a troca aparecer.
async function esperar(condicao, oque, { prazoMs = PRAZO_MS, passoMs = 100 } = {}) {
  const fim = Date.now() + prazoMs;
  for (;;) {
    let erro;
    // No meio da troca o OBS pode recusar pedidos ("not ready"): é para esperar, não desistir
    if (await condicao().catch((e) => ((erro = e), false))) return;
    if (Date.now() > fim) throw new Error(`o OBS não concluiu a tempo: ${oque}${erro ? ` (${erro.message})` : ''}`);
    await dormir(passoMs);
  }
}

const perfilAtual = async (obs) => (await chamar(obs, 'GetProfileList')).currentProfileName;

async function irParaPerfil(obs, profileName, { criar = false } = {}) {
  await chamar(obs, criar ? 'CreateProfile' : 'SetCurrentProfile', { profileName });
  await esperar(async () => (await perfilAtual(obs)) === profileName, `troca para o perfil "${profileName}"`);
}

const vertical = (v) =>
  v.baseWidth === LARGURA && v.baseHeight === ALTURA && v.outputWidth === LARGURA && v.outputHeight === ALTURA;

// Resolução vertical no perfil. O caminho óbvio (SetVideoSettings) derruba o OBS 32.1.2, que
// reinicia o vídeo na thread errada. Gravar no perfil e sair/voltar dele faz o próprio OBS
// recarregar o vídeo com segurança.
async function prepararPerfil(obs, feito) {
  const antes = await chamar(obs, 'GetProfileList');
  if (!antes.profiles.includes(NOME_OBS)) {
    await irParaPerfil(obs, NOME_OBS, { criar: true });
    feito.push(`perfil "${NOME_OBS}" criado`);
  } else if (antes.currentProfileName !== NOME_OBS) {
    await irParaPerfil(obs, NOME_OBS);
  }
  // Confere também o que está gravado no perfil: logo depois da troca, o vídeo ativo ainda pode
  // ser o do perfil anterior, que por acaso também seja vertical
  let jaEstava = vertical(await chamar(obs, 'GetVideoSettings'));
  for (const [parameterName, valor] of Object.entries({ BaseCX: LARGURA, BaseCY: ALTURA, OutputCX: LARGURA, OutputCY: ALTURA })) {
    const parametro = { parameterCategory: 'Video', parameterName };
    const { parameterValue } = await chamar(obs, 'GetProfileParameter', parametro);
    if (parameterValue === String(valor)) continue;
    jaEstava = false;
    await chamar(obs, 'SetProfileParameter', { ...parametro, parameterValue: String(valor) });
  }
  if (jaEstava) return;
  const outro = (await chamar(obs, 'GetProfileList')).profiles.find((p) => p !== NOME_OBS);
  await irParaPerfil(obs, outro || `${NOME_OBS} (apoio)`, { criar: !outro });
  await irParaPerfil(obs, NOME_OBS);
  await esperar(
    async () => vertical(await chamar(obs, 'GetVideoSettings')),
    `vídeo em ${LARGURA}x${ALTURA} (feche e abra o OBS e rode de novo)`
  );
  feito.push(`vídeo em ${LARGURA}x${ALTURA}`);
}

/**
 * Garante a fonte na cena; cria a fonte só se ela ainda não existir em cena nenhuma.
 * Devolve { criada, itemId }; itemId só vem quando a fonte entrou na cena agora.
 */
async function garantirFonte(obs, { cena, nome, tipo, ajustes, existentes, naCena, feito }) {
  if (!existentes.has(nome)) {
    const { sceneItemId } = await chamar(obs, 'CreateInput', { sceneName: cena, inputName: nome, inputKind: tipo, inputSettings: ajustes });
    existentes.add(nome);
    feito.push(`fonte "${nome}" criada`);
    return { criada: true, itemId: sceneItemId };
  }
  if (naCena.has(nome)) return { criada: false };
  const { sceneItemId } = await chamar(obs, 'CreateSceneItem', { sceneName: cena, sourceName: nome });
  feito.push(`fonte "${nome}" adicionada à cena "${cena}"`);
  return { criada: false, itemId: sceneItemId };
}

/**
 * Monta (ou completa) o OBS. Devolve o que foi feito e os avisos.
 * @param {{ call: (pedido: string, dados?: any) => Promise<any> }} obs
 */
export async function montar(obs, plano = planejar()) {
  const feito = [];
  const avisos = [];
  for (const [pedido, oque] of [['GetStreamStatus', 'transmitindo'], ['GetRecordStatus', 'gravando'], ['GetVirtualCamStatus', 'com a câmera virtual ligada']]) {
    // Trocar de perfil no meio de uma transmissão a derrubaria. (Sem câmera virtual instalada, o pedido falha.)
    const status = await chamar(obs, pedido).catch(() => null);
    if (status?.outputActive) throw new Error(`o OBS está ${oque}; pare antes de montar as cenas`);
  }

  await prepararPerfil(obs, feito);

  const colecoes = await chamar(obs, 'GetSceneCollectionList');
  const nova = !colecoes.sceneCollections.includes(NOME_OBS);
  if (nova || colecoes.currentSceneCollectionName !== NOME_OBS) {
    await chamar(obs, nova ? 'CreateSceneCollection' : 'SetCurrentSceneCollection', { sceneCollectionName: NOME_OBS });
    await esperar(
      async () => (await chamar(obs, 'GetSceneCollectionList')).currentSceneCollectionName === NOME_OBS,
      `troca para a coleção "${NOME_OBS}"`
    );
    if (nova) feito.push(`coleção de cenas "${NOME_OBS}" criada`);
  }

  const cenasIniciais = (await chamar(obs, 'GetSceneList')).scenes.map((c) => c.sceneName);
  const existentes = new Set((await chamar(obs, 'GetInputList')).inputs.map((i) => i.inputName));
  // Mudou a porta ou a senha do overlay no .env: a fonte que já existe continuava no endereço
  // antigo, e a live saía sem nenhum card
  if (existentes.has('overlay')) {
    const { inputSettings } = await chamar(obs, 'GetInputSettings', { inputName: 'overlay' });
    if (!apontaParaOverlay(inputSettings.url, plano.overlayUrl)) {
      await chamar(obs, 'SetInputSettings', { inputName: 'overlay', inputSettings: { url: plano.overlayUrl } });
      feito.push('endereço do overlay atualizado com a porta e a senha do .env');
    }
  }
  const especiais = await chamar(obs, 'GetSpecialInputs');
  // Som do computador já configurado como dispositivo global: outra captura dobraria a voz
  const somGlobal = !!(especiais.desktop1 || especiais.desktop2);

  for (const { nome: cena, video } of plano.cenas) {
    if (!cenasIniciais.includes(cena)) {
      await chamar(obs, 'CreateScene', { sceneName: cena });
      feito.push(`cena "${cena}" criada`);
    }
    const { sceneItems } = await chamar(obs, 'GetSceneItemList', { sceneName: cena });
    const naCena = new Set(sceneItems.map((i) => i.sourceName));
    const comum = { cena, existentes, naCena, feito };
    // Cena que já tinha o overlay: o que entra agora vai para baixo dele. O vídeo ocupa a tela
    // toda e, na frente, escondia os cards, a meta e o banner.
    let posicaoDoOverlay = sceneItems.find((i) => i.sourceName === 'overlay')?.sceneItemIndex;
    const porBaixoDoOverlay = async (itemId) => {
      if (itemId === undefined || posicaoDoOverlay === undefined) return;
      await chamar(obs, 'SetSceneItemIndex', { sceneName: cena, sceneItemId: itemId, sceneItemIndex: posicaoDoOverlay++ });
    };

    // Da camada de trás para a da frente: cada fonte nova entra por cima das anteriores
    if (!somGlobal) {
      const { itemId } = await garantirFonte(obs, { ...comum, nome: 'som_do_pc', tipo: 'wasapi_output_capture', ajustes: { device_id: 'default' } });
      await porBaixoDoOverlay(itemId);
    }
    if (plano.musica) {
      const { criada, itemId } = await garantirFonte(obs, {
        ...comum,
        nome: 'musica',
        tipo: 'ffmpeg_source',
        // Sem "reiniciar quando ativa": a música atravessa as trocas de cena
        ajustes: { is_local_file: true, local_file: plano.musica, looping: true, restart_on_activate: false },
      });
      if (criada) await chamar(obs, 'SetInputVolume', { inputName: 'musica', inputVolumeDb: VOLUME_MUSICA_DB });
      await porBaixoDoOverlay(itemId);
      // MP3 com capa embutida vira imagem na cena e piscava atrás do vídeo na troca: fica fora do quadro
      if (itemId !== undefined) {
        await chamar(obs, 'SetSceneItemTransform', { sceneName: cena, sceneItemId: itemId, sceneItemTransform: { positionX: LARGURA * 2 } });
      }
    }
    if (video) {
      const { itemId } = await garantirFonte(obs, {
        ...comum,
        nome: `video_${cena}`,
        tipo: 'ffmpeg_source',
        ajustes: { is_local_file: true, local_file: video, looping: true },
      });
      await porBaixoDoOverlay(itemId);
    } else {
      avisos.push(`cena "${cena}" sem vídeo: falta assets/videos/${cena}.mp4`);
    }
    await garantirFonte(obs, {
      ...comum,
      nome: 'overlay',
      tipo: 'browser_source',
      ajustes: { url: plano.overlayUrl, width: LARGURA, height: ALTURA, fps: 30, shutdown: false, restart_when_active: false },
    });
  }

  await chamar(obs, 'SetCurrentProgramScene', { sceneName: plano.cenaInicial });
  if (nova) {
    // A coleção nova nasce com uma cena vazia que não é do Teddy; nela a automação ficaria pausada
    const nossas = new Set(plano.cenas.map((c) => c.nome));
    for (const cena of cenasIniciais) {
      if (!nossas.has(cena)) await chamar(obs, 'RemoveScene', { sceneName: cena });
    }
  }
  if (!plano.musica) avisos.push('nenhuma trilha em assets/musica: a live fica sem música de fundo');
  return { feito, avisos };
}

/** Conecta no OBS do .env com prazo curto e mensagem que diz o que fazer. */
export async function conectarObs(prazoMs = 5000) {
  const obs = new OBSWebSocket();
  const url = `ws://${config.obs.host}:${config.obs.port}`;
  let timer;
  const limite = new Promise((_, rejeitar) => {
    timer = setTimeout(() => rejeitar(new Error(`sem resposta em ${prazoMs / 1000}s`)), prazoMs);
  });
  try {
    await Promise.race([obs.connect(url, config.obs.password || undefined), limite]);
    return obs;
  } catch (e) {
    obs.disconnect().catch(() => {});
    throw new Error(
      `não conectei ao OBS em ${url} (${e.message || e.code}). Abra o OBS, ligue Ferramentas > Configurações do Servidor WebSocket e confira a senha em OBS_PASSWORD no .env`,
      { cause: e }
    );
  } finally {
    clearTimeout(timer);
  }
}

// Execução direta: npm run obs:montar
if (process.argv[1]?.replaceAll('\\', '/').endsWith('/src/obs-montar.js')) {
  let obs;
  let codigo = 0;
  try {
    obs = await conectarObs();
    const { feito, avisos } = await montar(obs);
    for (const f of feito) log('obs', `✔ ${f}`);
    for (const a of avisos) log('obs', `⚠ ${a}`);
    log('obs', feito.length > 0 ? 'OBS montado para o Teddy.' : 'O OBS já estava montado; nada a mudar.');
    log('obs', 'Microfone: se quiser falar na live, adicione-o em Configurações > Áudio (o comando não liga microfone sozinho).');
  } catch (e) {
    log('obs', `✘ ${e.message}`);
    codigo = 1;
  }
  await obs?.disconnect().catch(() => {});
  process.exit(codigo);
}
