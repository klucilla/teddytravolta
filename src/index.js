// Orquestrador: cria as peças (overlay, OBS, sessão, fila, TikTok), liga uma na outra
// (orquestracao.js), arma os timers e cuida do encerramento.
import { config, log } from './config.js';
import { warmup } from './llm.js';
import { criarOrquestracao } from './orquestracao.js';
import { stopPlayback } from './player.js';
import { SessaoLive } from './sessao.js';
import { cleanupOldCache, prepararReserva } from './tts.js';
import { ObsController } from './obs.js';
import { OverlayServer } from './overlay-server.js';
import { TikTokSource } from './tiktok.js';

// Uma promessa rejeitada sem tratamento não pode passar em silêncio numa live de horas
process.on('unhandledRejection', (e) => {
  log('teddy', 'promessa rejeitada sem tratamento:');
  console.error(e); // direto no console: o log() achata quebras de linha e o stack ficaria ilegível
});

async function main() {
  log('teddy', '🕺🐻 Teddy Travolta Live iniciando...');
  log('teddy', `modo: ${config.simulator ? 'SIMULADOR' : `live de @${config.tiktokUsername}`}`);

  const overlay = new OverlayServer();
  await overlay.start();

  const obs = new ObsController();
  await obs.connect(); // não bloqueia se OBS estiver fechado

  warmup(); // pré-carrega o modelo da IA em paralelo (não bloqueia o início)
  // Remove áudios TTS antigos do cache antes dos eventos começarem (é rápido), para a
  // limpeza não apagar um arquivo que a fila acabou de reusar.
  await cleanupOldCache();
  prepararReserva(); // falas genéricas no cache para quando a voz cair (em segundo plano)

  const sessao = new SessaoLive();
  const orq = criarOrquestracao({ sessao, overlay, obs });
  const tiktok = new TikTokSource();
  orq.ligarTikTok(tiktok);

  const intervalos = [setInterval(() => orq.tickOverlay(), 20000)]; // o encerramento limpa todos
  if (config.challenge.everyMin > 0) {
    intervalos.push(setInterval(() => orq.tickDesafio(), config.challenge.everyMin * 60 * 1000));
  }

  await tiktok.start();
  log('teddy', '✅ tudo pronto! Aguardando eventos...');

  if (config.idlePromptSeconds > 0) intervalos.push(setInterval(() => orq.tickOcioso(), 5000));

  let encerrando = false;
  const shutdown = async () => {
    if (encerrando) process.exit(1); // segundo Ctrl+C: sai na hora
    encerrando = true;
    log('teddy', 'encerrando...');
    // Ordem importa: primeiro para de aceitar e processar eventos, depois cala o áudio e só
    // então desliga as integrações — senão a fila começava outra fala durante o encerramento.
    tiktok.stop();
    orq.queue.stop();
    for (const t of intervalos) clearInterval(t);
    stopPlayback(); // o ffplay em andamento não pode ficar falando depois do Ctrl+C
    overlay.stop();
    await obs.stop();
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

main().catch((e) => {
  console.error('Erro fatal:', e);
  process.exit(1);
});
