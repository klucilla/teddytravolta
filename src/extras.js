// Funcionalidades extras (painel, memória, diretor, cortes). Cada uma só é carregada se a
// chave dela estiver ligada no .env; com tudo desligado, nada aqui abre porta, cria pasta
// ou arquivo — o Teddy funciona exatamente como antes.
import { config, log } from './config.js';

/**
 * Liga as extras ativas. Devolve { diretorAtivo, parar() }.
 * @param {{ orq: any, sessao: any, tiktok: any, obs: any, overlay: any, intervalos: any[], modoEnsaio?: boolean }} pecas
 */
export async function ligarExtras(pecas) {
  const paradas = [];
  const ativas = { painel: false, memoria: false, diretor: false, cortes: false };
  let diretorAtivo = false;

  // Cada extra é isolada: se uma falhar ao ligar, ela fica desligada e a live segue
  const tentar = async (nome, ligar) => {
    try {
      const parar = await ligar();
      if (parar) {
        ativas[nome] = true;
        paradas.push(parar);
      }
    } catch (e) {
      log('teddy', `⚠ ${nome} desligado: falhou ao iniciar (${e.message})`);
    }
  };

  // Memória de espectadores: só na live real. Simulador e ensaio usam nomes e ids falsos e
  // não podem gravar nada (nem contar lives).
  let memoria = null;
  if (config.memoria.enabled && (config.simulator || pecas.modoEnsaio)) {
    log('memoria', 'memória de espectadores não liga no simulador nem no ensaio (só na live real)');
  } else if (config.memoria.enabled) {
    await tentar('memoria', async () => {
      const { abrirMemoria } = await import('./memoria.js');
      const { limparVozTemporaria } = await import('./tts.js');
      await limparVozTemporaria(); // sobras de uma execução encerrada à força
      memoria = await abrirMemoria({ dir: config.dadosDir, retencaoDias: config.memoria.retencaoDias });
      if (!memoria) return null;
      pecas.orq.usarMemoria(memoria);
      const lote = setInterval(() => memoria.descarregar(), 30 * 1000);
      const varredura = setInterval(() => limparVozTemporaria(5 * 60 * 1000), 2 * 60 * 1000);
      return async () => {
        clearInterval(lote);
        clearInterval(varredura);
        pecas.orq.usarMemoria(null);
        memoria.fechar();
        await limparVozTemporaria();
      };
    });
  }

  // Diretor automático: dono único do ocioso e do desafio. No ensaio quem dita o ritmo é o
  // roteiro (passos "ocioso" e "desafio"), então ele não liga lá.
  let diretor = null;
  if (config.diretor.enabled && pecas.modoEnsaio) {
    log('diretor', 'diretor automático não liga no ensaio (o roteiro controla ocioso e desafio)');
  } else if (config.diretor.enabled) {
    await tentar('diretor', async () => {
      const { criarDiretor } = await import('./diretor.js');
      diretor = criarDiretor({ orq: pecas.orq });
      const passo = setInterval(() => diretor.tick(), 5000);
      diretorAtivo = true;
      log('diretor', 'diretor automático ligado: decide ocioso, desafio e boas-vindas coletivas pelo ritmo da live');
      return () => {
        clearInterval(passo);
        diretor.parar();
      };
    });
  }

  // Central de cortes: marca destaques no tempo da gravação do OBS (nunca inicia gravação)
  let cortes = null;
  if (config.cortes.enabled && pecas.modoEnsaio) {
    log('cortes', 'central de cortes não liga no ensaio');
  } else if (config.cortes.enabled) {
    await tentar('cortes', async () => {
      const { criarCortes } = await import('./cortes.js');
      cortes = criarCortes({ orq: pecas.orq, obs: pecas.obs });
      log('cortes', 'central de cortes ligada: com o OBS gravando, os destaques são marcados; depois da live, npm run cortes -- <gravação.mp4>');
      return () => cortes.parar();
    });
  }

  if (config.painel.enabled) {
    await tentar('painel', async () => {
      const { iniciarPainel } = await import('./painel.js');
      const painel = await iniciarPainel({ ...pecas, memoria, diretor, cortes });
      return painel ? () => painel.parar() : null;
    });
  }

  return {
    diretorAtivo,
    ativas,
    async parar() {
      for (const p of paradas.reverse()) {
        try {
          await p();
        } catch {
          // encerramento é melhor-esforço
        }
      }
    },
  };
}

/** Quais extras estão ligadas no .env (para o log de inicialização). */
export function extrasLigadas() {
  return Object.entries({
    painel: config.painel.enabled,
    memoria: config.memoria.enabled,
    diretor: config.diretor.enabled,
    cortes: config.cortes.enabled,
  })
    .filter(([, ligada]) => ligada)
    .map(([nome]) => nome);
}
