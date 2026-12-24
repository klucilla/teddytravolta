// Orquestrador: TikTok Live -> fila de agradecimentos -> TTS + áudio + OBS + overlay.
import { config, log, paraLog } from './config.js';
import { DESAFIOS, venceuDesafio } from './desafio.js';
import { warmup } from './llm.js';
import { proximaMeta, quantidadeValida } from './meta.js';
import { stopPlayback } from './player.js';
import { cleanupOldCache, prepararReserva } from './tts.js';
import { ObsController } from './obs.js';
import { OverlayServer } from './overlay-server.js';
import { ThankQueue } from './queue.js';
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

  // Marca quando algo aconteceu por último (para as falas de engajamento no ocioso)
  let lastActivity = Date.now();
  const bump = () => { lastActivity = Date.now(); };
  const intervalos = []; // para o encerramento limpar

  // A live está no ar? Com o TikTok desconectado (live encerrada, suspensa ou caída), o
  // Teddy não puxa papo nem lança desafio: antes ele seguia falando sozinho para ninguém
  // até alguém dar Ctrl+C. Os agradecimentos já na fila continuam.
  let liveNoAr = false;

  // ===== Desafio-relâmpago: o 1º a mandar o gatilho no chat vence =====
  // A janela só abre quando o Teddy ANUNCIA (onAnnounce). Antes abria ao entrar na fila,
  // antes da fala, e quem comentasse o gatilho nesse intervalo vencia sem ter ouvido.
  let desafioAtivo = null; // { trigger, until }
  let desafioPendenteDesde = 0; // lançado, esperando a vez na fila (0 = nenhum)

  const queue = new ThankQueue({
    onAnnounce: (a) => {
      bump();
      if (a.type === 'challenge') {
        desafioPendenteDesde = 0;
        desafioAtivo = { trigger: a.trigger, until: Date.now() + config.challenge.windowSec * 1000 };
        log('desafio', `valendo: "${a.trigger}" por ${config.challenge.windowSec}s`);
      }
      overlay.broadcast(a);
      if (a.celebrationSeconds > 0) {
        obs.celebrate(a.celebrationSeconds); // presentes/marcos: festa
      } else if (a.shareSeconds > 0 && config.obs.sceneShare) {
        obs.showTemporary(config.obs.sceneShare, a.shareSeconds); // share: brinde de martini no bar
      } else if (a.welcomeSeconds > 0 && config.obs.sceneWelcome) {
        obs.showTemporary(config.obs.sceneWelcome, a.welcomeSeconds); // entrada: boas-vindas
      } else if (a.moonwalkSeconds > 0 && config.obs.sceneMoonwalk) {
        obs.showTemporary(config.obs.sceneMoonwalk, a.moonwalkSeconds); // rajada de likes: moonwalk
      } else if (a.talkSeconds > 0 && config.obs.sceneTalk) {
        obs.showTemporary(config.obs.sceneTalk, a.talkSeconds); // follows/comentários/ocioso: urso falando
      }
    },
    // O ocioso conta a partir do FIM da fala, não do começo: senão o tempo que o Teddy
    // passou falando entra na conta e ele emenda "tá todo mundo quieto" logo depois de
    // uma fala longa (quanto mais longa a frase da IA, mais cedo o ocioso dispara).
    onDone: (a) => {
      bump();
      if (a.type === 'challenge') desafioPendenteDesde = 0;
    },
  });

  // ===== Meta da live (barra de progresso no overlay) =====
  const metaAtiva = config.meta.type === 'followers' || config.meta.type === 'coins';
  let metaAtual = 0;
  let metaAlvo = config.meta.target;
  let roomIdSessao = null; // sala da live cujo estado está em uso
  const metaLabel = () =>
    config.meta.type === 'coins'
      ? `🪙 Meta de coins da live: ${metaAtual}/${metaAlvo}`
      : `➕ Meta de novos seguidores: ${metaAtual}/${metaAlvo}`;
  const metaBroadcast = () => {
    if (metaAtiva) overlay.broadcast({ type: 'meta_progress', current: metaAtual, target: metaAlvo, label: metaLabel() });
  };
  const metaAdd = (valor) => {
    const n = quantidadeValida(valor);
    if (!metaAtiva || n === 0) return;
    metaAtual += n;
    if (metaAtual >= metaAlvo) {
      queue.push({ type: 'meta', metaTipo: config.meta.type, alvo: metaAlvo, value: metaAtual });
      // Próxima meta sempre à frente do acumulado (um presentão pode pular várias)
      metaAlvo = proximaMeta(metaAlvo, metaAtual, config.meta.step);
      log('meta', `meta batida! próxima: ${metaAlvo}`);
    }
    metaBroadcast();
  };
  // A cada 20s: barra da meta e configuração do overlay (a IA pode ter caído ou voltado)
  intervalos.push(setInterval(() => {
    metaBroadcast();
    overlay.atualizarConfig();
  }, 20000));

  // Estado entregue na hora a um overlay que conectar (ou recarregar) no meio da live
  overlay.definirEstado(() => {
    const msgs = [];
    if (metaAtiva) msgs.push({ type: 'meta_progress', current: metaAtual, target: metaAlvo, label: metaLabel() });
    if (desafioAtivo && Date.now() < desafioAtivo.until) {
      msgs.push({
        type: 'challenge',
        trigger: desafioAtivo.trigger,
        overlaySeconds: Math.max(1, Math.round((desafioAtivo.until - Date.now()) / 1000)),
        reapresentado: true,
      });
    }
    return msgs;
  });

  if (config.challenge.everyMin > 0) {
    intervalos.push(setInterval(() => {
      // Expira desafio antigo mesmo sem comentários (senão nunca lança outro)
      if (desafioAtivo && Date.now() > desafioAtivo.until) {
        log('desafio', `expirou sem vencedor ("${desafioAtivo.trigger}")`);
        desafioAtivo = null;
      }
      // Rede de segurança: um anúncio que nunca aconteceu não pode travar os próximos
      if (desafioPendenteDesde && Date.now() - desafioPendenteDesde > 120000) desafioPendenteDesde = 0;
      if (!liveNoAr || desafioAtivo || desafioPendenteDesde || queue.size > 0 || queue.busy) return; // só em momento tranquilo
      const d = DESAFIOS[Math.floor(Math.random() * DESAFIOS.length)];
      desafioPendenteDesde = Date.now();
      bump();
      queue.push({ type: 'challenge', trigger: d.trigger, anuncio: d.anuncio, windowSec: config.challenge.windowSec });
      log('desafio', `lançado: "${d.trigger}" (a janela abre quando o Teddy anunciar)`);
    }, config.challenge.everyMin * 60 * 1000));
  }

  // Follow e share: um agradecimento por pessoa (share: de novo só depois de 10 min).
  // Seguir e deixar de seguir em sequência virava uma metralhadora de "valeu" com o nome
  // da pessoa — e inflava a meta de seguidores. Só vale para eventos com id (live real).
  const jaAgradecidos = { follow: new Map(), share: new Map() };
  const REPETE_APOS_MS = { follow: Infinity, share: 10 * 60 * 1000 };
  const primeiraVez = (tipo, ev) => {
    if (!ev.id) return true;
    // Faxina: quem compartilhou há mais de 10 min já pode ser esquecido (antes o mapa só crescia)
    if (tipo === 'share' && jaAgradecidos.share.size > 500) {
      for (const [id, quando] of jaAgradecidos.share) {
        if (Date.now() - quando >= REPETE_APOS_MS.share) jaAgradecidos.share.delete(id);
      }
    }
    const ultimo = jaAgradecidos[tipo].get(ev.id);
    if (ultimo && Date.now() - ultimo < REPETE_APOS_MS[tipo]) return false;
    jaAgradecidos[tipo].set(ev.id, Date.now());
    return true;
  };

  const tiktok = new TikTokSource();
  tiktok.on('gift', (g) => {
    bump();
    queue.push({ type: 'gift', ...g });
    if (config.meta.type === 'coins' && g.valorConhecido !== false) metaAdd(g.coins || 0);
  });
  tiktok.on('follow', (f) => {
    bump();
    if (!primeiraVez('follow', f)) return;
    if (config.thankFollows) queue.push({ type: 'follow', ...f });
    if (config.meta.type === 'followers') metaAdd(1);
  });
  tiktok.on('share', (s) => {
    bump();
    if (primeiraVez('share', s)) queue.push({ type: 'share', ...s });
  });
  let joinCount = 0;
  let commentCount = 0;

  // Outra live (sala diferente): o que pertence à live anterior não pode vazar para esta.
  // Antes meta, "já agradecidos" e contadores sobreviviam a uma reconexão em outra sala —
  // quem seguiu ontem não era agradecido hoje. Reconectar na MESMA sala mantém tudo.
  const novaSessao = (roomId) => {
    metaAtual = 0;
    metaAlvo = config.meta.target;
    jaAgradecidos.follow.clear();
    jaAgradecidos.share.clear();
    joinCount = 0;
    commentCount = 0;
    desafioAtivo = null;
    desafioPendenteDesde = 0;
    log('teddy', `nova live (sala ${roomId}): meta, agradecimentos e contadores zerados`);
    metaBroadcast();
  };

  // Boas-vindas só 1 a cada N entradas (lives movimentadas têm MUITAS entradas).
  // Entrar na sala NÃO conta como interação para o ocioso: numa live com gente entrando o
  // tempo todo, o Teddy nunca puxava papo, mesmo com o chat parado.
  tiktok.on('join', (j) => {
    if (config.welcomeEvery <= 0) return;
    joinCount++;
    if (joinCount % config.welcomeEvery === 0) queue.push({ type: 'join', ...j });
  });
  tiktok.on('likes', (l) => {
    bump();
    if (config.thankLikes) queue.push({ type: 'likes', ...l });
  });
  // Comemora marcos de espectadores (10, 20, 30... conforme MILESTONE_EVERY)
  tiktok.on('milestone', (m) => { bump(); queue.push({ type: 'milestone', ...m }); });
  // Comentários: loga sempre; responde por voz. Com público pequeno, responde TODOS;
  // com público grande, só 1 a cada LLM_COMMENT_EVERY (chat fica intenso).
  tiktok.on('comment', (c) => {
    bump();
    log('chat', config.logChat ? `${c.user}: ${paraLog(c.text)}` : `${c.user} comentou`);
    // Desafio-relâmpago: o primeiro comentário com o gatilho vence
    if (desafioAtivo) {
      if (Date.now() > desafioAtivo.until) {
        log('desafio', `expirou sem vencedor ("${desafioAtivo.trigger}")`);
        desafioAtivo = null;
      } else if (venceuDesafio(c.text, desafioAtivo.trigger)) {
        log('desafio', `🏆 vencedor: ${c.user}`);
        desafioAtivo = null;
        queue.push({ type: 'challenge_win', ...c });
        return; // o campeão já ganha o anúncio; não precisa da resposta normal da IA
      }
    }
    if (!config.llm.enabled || !config.llm.comments) return;
    commentCount++;
    const every = (tiktok.currentViewers || 0) > config.llm.commentBusyViewers ? config.llm.commentEvery : 1;
    if (commentCount % every === 0) queue.push({ type: 'comment', ...c });
  });
  tiktok.on('connected', (info) => {
    if (info.novaSala && !info.primeira && roomIdSessao !== null) novaSessao(info.roomId);
    roomIdSessao = info.roomId ?? null;
    liveNoAr = true;
    bump(); // o ocioso conta a partir da (re)conexão, não de antes da queda
    log('teddy', `TikTok conectado (${info.mode})`);
  });
  tiktok.on('disconnected', () => {
    liveNoAr = false;
    if (desafioAtivo) {
      log('desafio', `cancelado: a live caiu ("${desafioAtivo.trigger}")`);
      desafioAtivo = null;
    }
    log('teddy', 'TikTok desconectado: falas de engajamento e desafios em pausa até a live voltar');
  });

  await tiktok.start();
  log('teddy', '✅ tudo pronto! Aguardando eventos...');

  // Falas de engajamento: se ninguém interagir por IDLE_PROMPT_SECONDS, o Teddy puxa papo.
  if (config.idlePromptSeconds > 0) {
    intervalos.push(setInterval(() => {
      if (liveNoAr && queue.size === 0 && !queue.busy && Date.now() - lastActivity >= config.idlePromptSeconds * 1000) {
        bump();
        queue.push({ type: 'idle' });
      }
    }, 5000));
  }

  let encerrando = false;
  const shutdown = async () => {
    if (encerrando) process.exit(1); // segundo Ctrl+C: sai na hora
    encerrando = true;
    log('teddy', 'encerrando...');
    // Ordem importa: primeiro para de aceitar e processar eventos, depois cala o áudio e só
    // então desliga as integrações — senão a fila começava outra fala durante o encerramento.
    tiktok.stop();
    queue.stop();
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
