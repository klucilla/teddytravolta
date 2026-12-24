// Montagem do Teddy: cria as peças (overlay, OBS, sessão, fila, TikTok), liga uma na outra,
// arma os timers e liga as funcionalidades extras que estiverem ativas no .env.
// Usada pelo programa (index.js) e pelo estúdio de ensaio (ensaio.js), que troca a conexão
// do TikTok por um roteiro.
import { config, log } from './config.js';
import { ligarExtras } from './extras.js';
import { warmup } from './llm.js';
import { ObsController } from './obs.js';
import { criarOrquestracao } from './orquestracao.js';
import { OverlayServer } from './overlay-server.js';
import { stopPlayback } from './player.js';
import { SessaoLive } from './sessao.js';
import { TikTokSource } from './tiktok.js';
import { cleanupOldCache, prepararReserva } from './tts.js';

// OBS de mentira (para ensaio sem OBS): aceita as mesmas chamadas e não faz nada.
const obsAusente = {
  connected: false,
  modoManual: false,
  connect: async () => {},
  celebrate: async () => {},
  showTemporary: async () => {},
  stop: async () => {},
};

/**
 * @param {{
 *   criarConexao?: (usuario: string) => any,
 *   semObs?: boolean,
 *   aquecer?: boolean,
 *   opcoesFila?: any,
 *   modoEnsaio?: boolean,
 * }} [opcoes]
 *   criarConexao: conexão roteirizada no lugar da biblioteca (estúdio de ensaio e testes).
 *   semObs: não conecta no OBS. aquecer: pré-carrega IA e falas de reserva (padrão true).
 *   opcoesFila: troca preparo/reprodução da fila (ensaio --seco e testes).
 */
export async function iniciarTeddy({ criarConexao, semObs = false, aquecer = true, opcoesFila, modoEnsaio = false } = {}) {
  const overlay = new OverlayServer();
  await overlay.start();

  const obs = semObs ? obsAusente : new ObsController();
  await obs.connect(); // não bloqueia se OBS estiver fechado

  if (aquecer) {
    warmup(); // pré-carrega o modelo da IA em paralelo (não bloqueia o início)
    // Remove áudios TTS antigos do cache antes dos eventos começarem (é rápido), para a
    // limpeza não apagar um arquivo que a fila acabou de reusar.
    await cleanupOldCache();
    prepararReserva(); // falas genéricas no cache para quando a voz cair (em segundo plano)
  }

  const sessao = new SessaoLive();
  const orq = criarOrquestracao({ sessao, overlay, obs, opcoesFila });
  const tiktok = new TikTokSource({ criarConexao });
  orq.ligarTikTok(tiktok);

  const intervalos = [setInterval(() => orq.tickOverlay(), 20000)]; // o encerramento limpa todos
  const extras = await ligarExtras({ orq, sessao, tiktok, obs, overlay, intervalos, modoEnsaio });
  if (!extras.diretorAtivo && config.challenge.everyMin > 0) {
    intervalos.push(setInterval(() => orq.tickDesafio(), config.challenge.everyMin * 60 * 1000));
  }

  await tiktok.start();
  log('teddy', '✅ tudo pronto! Aguardando eventos...');

  if (!extras.diretorAtivo && config.idlePromptSeconds > 0) {
    intervalos.push(setInterval(() => orq.tickOcioso(), 5000));
  }

  let parado = false;
  /** Encerra tudo na ordem certa (sem sair do processo). */
  async function parar() {
    if (parado) return;
    parado = true;
    // Ordem importa: primeiro para de aceitar e processar eventos, depois cala o áudio e só
    // então desliga as integrações — senão a fila começava outra fala durante o encerramento.
    tiktok.stop();
    orq.queue.stop();
    for (const t of intervalos) clearInterval(t);
    stopPlayback(); // o ffplay em andamento não pode ficar falando depois do Ctrl+C
    await extras.parar();
    overlay.stop();
    await obs.stop();
  }

  return { orq, sessao, tiktok, overlay, obs, extras, parar };
}
