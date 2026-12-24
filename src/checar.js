// Conferência antes da live: npm run checar
// Passa por tudo que só costuma falhar com a live no ar (OBS, cenas, vídeos, overlay, voz,
// IA, áudio) e diz o que arrumar. Não muda nada no OBS, não conecta no TikTok e não toca som.
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { config, ROOT_DIR } from './config.js';
import { respondToComment, warmup } from './llm.js';
import { ALTURA, LARGURA, apontaParaOverlay, chamar, conectarObs, planejar } from './obs-montar.js';
import { apagarVozTemporaria, sintetizarTemporario } from './tts.js';

/** @typedef {{ nivel: 'ok' | 'aviso' | 'erro', texto: string }} Resultado */
const ok = (texto) => /** @type {Resultado} */ ({ nivel: 'ok', texto });
const aviso = (texto) => /** @type {Resultado} */ ({ nivel: 'aviso', texto });
const erro = (texto) => /** @type {Resultado} */ ({ nivel: 'erro', texto });

function checarAmbiente() {
  const r = [];
  const maior = Number(process.versions.node.split('.')[0]);
  r.push(maior >= 22 ? ok(`Node ${process.versions.node}`) : erro(`Node ${process.versions.node}: precisa do 22 ou mais novo`));
  if (!fs.existsSync(path.join(ROOT_DIR, '.env'))) {
    r.push(erro('falta o arquivo .env (copie o .env.example e preencha)'));
  } else if (!config.tiktokUsername || /^seu_/i.test(config.tiktokUsername)) {
    r.push(erro('TIKTOK_USERNAME vazio no .env'));
  } else {
    r.push(ok(`usuário do TikTok: ${config.tiktokUsername}`));
  }
  r.push(config.simulator ? aviso('SIMULATOR=true: o npm start vai rodar a live FALSA') : ok('modo live real (SIMULATOR=false)'));
  for (const programa of ['ffplay', 'ffprobe']) {
    const p = spawnSync(programa, ['-version'], { stdio: 'ignore', timeout: 5000 });
    r.push(p.status === 0 ? ok(`${programa} instalado`) : erro(`${programa} não encontrado: winget install Gyan.FFmpeg.Essentials`));
  }
  if (config.jingleFile) {
    r.push(fs.existsSync(config.jingleFile) ? ok('vinheta dos presentes grandes encontrada') : aviso('JINGLE_FILE não existe: presente grande sai sem a vinheta'));
  }
  return r;
}

async function checarVoz() {
  let arquivo;
  try {
    arquivo = await sintetizarTemporario('Boa noite, pista!');
    return [fs.statSync(arquivo).size > 1000 ? ok(`voz funcionando (${config.ttsVoice})`) : erro('a voz devolveu um áudio vazio')];
  } catch (e) {
    return [erro(`voz fora do ar (${e.message}); confira a internet e o TTS_VOICE`)];
  } finally {
    if (arquivo) await apagarVozTemporaria(arquivo);
  }
}

export async function checarIA() {
  if (!config.llm.enabled) return [aviso('IA desligada (LLM_ENABLED=false): o Teddy não responde ao chat')];
  const inicio = Date.now();
  if (!(await warmup())) return [erro(`IA não respondeu com o modelo ${config.llm.model}; abra o Ollama e confira o LLM_MODEL`)];
  const carga = ((Date.now() - inicio) / 1000).toFixed(1);
  if (!config.llm.comments) return [ok(`IA respondendo (${config.llm.model}, ${carga}s para carregar)`)];

  // O aquecimento tem prazo folgado. Na live vale o LLM_TIMEOUT_MS, e cada comentário passa por
  // duas perguntas (moderar e responder): só um comentário de verdade prova que vai funcionar.
  // Duas tentativas, porque uma resposta isolada pode ser descartada (sem fim, com lacuna).
  for (let tentativa = 1; tentativa <= 2; tentativa++) {
    const t0 = Date.now();
    const resposta = await respondToComment({ user: 'Ana', text: 'manda um salve pra galera!' });
    const tempoMs = Date.now() - t0;
    if (!resposta) continue;
    const texto = `IA respondendo ao chat em ${(tempoMs / 1000).toFixed(1)}s (${config.llm.model}, ${carga}s para carregar)`;
    return tempoMs > config.llm.timeoutMs / 2
      ? [aviso(`${texto}: perto do limite de ${config.llm.timeoutMs / 1000}s; um modelo menor é mais seguro`)]
      : [ok(texto)];
  }
  return [erro(`a IA (${config.llm.model}) carregou, mas não respondeu a um comentário de teste em ${config.llm.timeoutMs / 1000}s: use um modelo menor ou aumente o LLM_TIMEOUT_MS`)];
}

/** A porta do overlay está livre? Ocupada pelo próprio Teddy já rodando também é aviso. */
function checarPorta(porta, nome) {
  return new Promise((resolver) => {
    const s = http.createServer();
    s.once('error', () => resolver([aviso(`porta ${porta} (${nome}) ocupada: o Teddy já está rodando ou outro programa usa essa porta`)]));
    s.listen(porta, '127.0.0.1', () => s.close(() => resolver([ok(`porta ${porta} (${nome}) livre`)])));
  });
}

/**
 * Confere o que está montado no OBS contra o que o .env espera.
 * @param {{ call: (pedido: string, dados?: any) => Promise<any> }} obs
 */
export async function checarCenas(obs, plano = planejar(), existe = fs.existsSync) {
  const r = [];
  const pedir = (pedido, dados) => chamar(obs, pedido, dados);
  const v = await pedir('GetVideoSettings');
  r.push(
    v.baseWidth === LARGURA && v.baseHeight === ALTURA
      ? ok(`OBS em ${LARGURA}x${ALTURA}`)
      : erro(`OBS em ${v.baseWidth}x${v.baseHeight}: o vertical da live é ${LARGURA}x${ALTURA} (npm run obs:montar)`)
  );
  const { scenes, currentProgramSceneName } = await pedir('GetSceneList');
  const nomes = new Set(scenes.map((s) => s.sceneName));
  const faltando = plano.cenas.filter((c) => !nomes.has(c.nome)).map((c) => c.nome);
  if (faltando.length > 0) r.push(erro(`cenas que não existem no OBS: ${faltando.join(', ')} (npm run obs:montar)`));

  const { inputs } = await pedir('GetInputList');
  const tipos = new Map(inputs.map((i) => [i.inputName, i.unversionedInputKind || i.inputKind]));

  // Som do computador (a voz do Teddy): dispositivo global, que vale em toda cena, ou uma
  // captura em cada cena. Fonte muda não conta: a live sairia sem voz do mesmo jeito.
  const especiais = await pedir('GetSpecialInputs');
  const capturas = [...tipos].filter(([, tipo]) => tipo === 'wasapi_output_capture').map(([nome]) => nome);
  const globais = [especiais.desktop1, especiais.desktop2].filter(Boolean);
  const comSom = new Set();
  for (const nome of new Set([...capturas, ...globais])) {
    if (!(await pedir('GetInputMute', { inputName: nome })).inputMuted) comSom.add(nome);
  }
  const somEmTodas = globais.some((nome) => comSom.has(nome));
  const semSom = [];

  let certas = 0;
  for (const { nome } of plano.cenas.filter((c) => nomes.has(c.nome))) {
    const { sceneItems } = await pedir('GetSceneItemList', { sceneName: nome });
    // Na ordem do OBS: a primeira fonte é a do fundo
    const visiveis = sceneItems.filter((i) => i.sceneItemEnabled !== false).map((i) => i.sourceName);
    const problemas = [];
    let video = -1;
    for (const [i, fonte] of visiveis.entries()) {
      if (tipos.get(fonte) !== 'ffmpeg_source') continue;
      const { inputSettings } = await pedir('GetInputSettings', { inputName: fonte });
      const arquivo = inputSettings.local_file || '';
      if (/\.(mp4|mov|mkv|webm)$/i.test(arquivo)) video = i;
      if (arquivo && !existe(arquivo)) problemas.push(`arquivo sumiu: ${path.basename(arquivo)}`);
    }
    if (video < 0) problemas.push('sem vídeo');

    // Fonte Navegador qualquer não serve: pode ser um widget de alertas, ou o overlay no
    // endereço antigo (o endereço não vai para a tela porque pode ter a senha)
    const navegadores = [...visiveis.entries()].filter(([, f]) => tipos.get(f) === 'browser_source');
    let overlay = -1;
    for (const [i, fonte] of navegadores) {
      const { inputSettings } = await pedir('GetInputSettings', { inputName: fonte });
      if (apontaParaOverlay(inputSettings.url, plano.overlayUrl)) overlay = i;
    }
    if (navegadores.length === 0) problemas.push('sem o overlay');
    else if (overlay < 0) problemas.push('a fonte Navegador não usa a porta e a senha do overlay que estão no .env (npm run obs:montar)');
    else if (overlay < video) problemas.push('o vídeo está na frente do overlay e esconde os cards (no OBS, arraste o overlay para o topo da lista)');
    if (!somEmTodas && !visiveis.some((f) => comSom.has(f))) semSom.push(nome);
    if (problemas.length > 0) r.push(erro(`cena "${nome}": ${problemas.join('; ')}`));
    else certas++;
  }
  if (certas > 0) r.push(ok(`${certas} de ${plano.cenas.length} cenas completas (vídeo + overlay)`));

  if (somEmTodas || (semSom.length === 0 && comSom.size > 0)) {
    r.push(ok('som do computador (a voz do Teddy) entra no OBS'));
  } else if (capturas.length + globais.length === 0) {
    r.push(erro('o OBS não captura o som do computador: a live sai sem a voz (npm run obs:montar)'));
  } else if (comSom.size === 0) {
    r.push(erro('a captura do som do computador está muda no OBS: a live sai sem a voz (clique no alto-falante dela no Mixer)'));
  } else {
    r.push(erro(`cenas sem o som do computador, onde o Teddy fica sem voz: ${semSom.join(', ')} (npm run obs:montar)`));
  }
  if (nomes.has(currentProgramSceneName) && !plano.cenas.some((c) => c.nome === currentProgramSceneName)) {
    r.push(aviso(`o OBS está na cena "${currentProgramSceneName}", que não é do Teddy: a troca automática fica pausada até você escolher uma cena dele`));
  }
  // Só confere se existe; o valor da chave nunca é mostrado
  const servico = await pedir('GetStreamServiceSettings').catch(() => null);
  if (servico && !servico.streamServiceSettings?.key) {
    r.push(aviso('sem chave de transmissão no OBS: pegue a da live em livecenter.tiktok.com/producer (muda a cada live)'));
  }
  return r;
}

async function checarObs() {
  let obs;
  try {
    obs = await conectarObs();
    return [ok('conectado ao OBS'), ...(await checarCenas(obs))];
  } catch (e) {
    return [erro(e.message)];
  } finally {
    await obs?.disconnect().catch(() => {});
  }
}

// Execução direta: npm run checar
if (process.argv[1]?.replaceAll('\\', '/').endsWith('/src/checar.js')) {
  console.log('\nConferindo tudo antes da live...\n');
  const partes = await Promise.all([
    checarAmbiente(),
    checarPorta(config.overlayPort, 'overlay'),
    config.painel.enabled ? checarPorta(config.painel.port, 'painel') : [],
    checarObs(),
    checarVoz(),
    checarIA(),
  ]);
  const todos = partes.flat();
  const simbolo = { ok: '✔', aviso: '⚠', erro: '✘' };
  console.log('');
  for (const { nivel, texto } of todos) console.log(`  ${simbolo[nivel]} ${texto}`);
  const erros = todos.filter((t) => t.nivel === 'erro').length;
  const avisos = todos.filter((t) => t.nivel === 'aviso').length;
  console.log(erros > 0 ? `\n${erros} problema(s) para resolver antes da live.\n` : `\nTudo pronto para a live${avisos > 0 ? ` (${avisos} aviso(s) acima)` : ''}.\n`);
  process.exit(erros > 0 ? 1 : 0);
}
