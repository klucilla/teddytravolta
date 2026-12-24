// Ponto de entrada: monta o Teddy (teddy.js) e cuida do Ctrl+C.
import { config, log } from './config.js';
import { extrasLigadas } from './extras.js';
import { iniciarTeddy } from './teddy.js';

// Uma promessa rejeitada sem tratamento não pode passar em silêncio numa live de horas
process.on('unhandledRejection', (e) => {
  log('teddy', 'promessa rejeitada sem tratamento:');
  console.error(e); // direto no console: o log() achata quebras de linha e o stack ficaria ilegível
});

async function main() {
  log('teddy', '🕺🐻 Teddy Travolta Live iniciando...');
  log('teddy', `modo: ${config.simulator ? 'SIMULADOR' : `live de @${config.tiktokUsername}`}`);
  const extras = extrasLigadas();
  if (extras.length > 0) log('teddy', `funcionalidades extras pedidas no .env: ${extras.join(', ')} (cada uma avisa abaixo se ligou)`);

  const teddy = await iniciarTeddy();

  let encerrando = false;
  const shutdown = async () => {
    if (encerrando) process.exit(1); // segundo Ctrl+C: sai na hora
    encerrando = true;
    log('teddy', 'encerrando...');
    await teddy.parar();
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

main().catch((e) => {
  console.error('Erro fatal:', e);
  process.exit(1);
});
