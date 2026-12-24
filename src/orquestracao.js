// Ligação entre as peças: eventos do TikTok -> sessão -> fila -> overlay/OBS.
// Separada do index.js (que só cria as peças, os timers e o encerramento) para poder ser
// testada com eventos exatos — o simulador é aleatório demais para provar, por exemplo,
// que o vencedor do desafio e a meta são anunciados.
import { EventEmitter } from 'node:events';
import { config, log, paraLog } from './config.js';
import { DESAFIOS } from './desafio.js';
import { avisarSofrimento } from './llm.js';
import { pedeAjuda } from './moderation.js';
import { ThankQueue } from './queue.js';

/**
 * @param {{
 *   sessao: import('./sessao.js').SessaoLive,
 *   overlay: { broadcast: (m: any) => void, atualizarConfig: () => void, definirEstado: (fn: () => any[]) => void },
 *   obs: { celebrate: (s: number) => any, showTemporary: (cena: string, s: number) => any, encerrarCenaTemporaria?: () => any },
 *   cfg?: any,
 *   opcoesFila?: any,
 *   agora?: () => number,
 * }} pecas
 *   opcoesFila: só para testes (preparo/reprodução em memória).
 */
export function criarOrquestracao({ sessao, overlay, obs, cfg = config, opcoesFila = {}, agora = () => Date.now() }) {
  // Marca quando algo aconteceu por último (para as falas de engajamento no ocioso)
  let ultimaAtividade = agora();
  const bump = () => {
    ultimaAtividade = agora();
  };

  // A live está no ar? Com o TikTok desconectado (live encerrada, suspensa ou caída), o
  // Teddy não puxa papo nem lança desafio: antes ele seguia falando sozinho para ninguém
  // até alguém dar Ctrl+C. Os agradecimentos já na fila continuam.
  let liveNoAr = false;

  // Ponto de escuta único para as funcionalidades extras (painel, memória, diretor, cortes):
  //   'evento'   { tipo, dados }  — tudo que chega do TikTok (já normalizado)
  //   'anuncio'  anúncio          — o Teddy começou a anunciar
  //   'fim'      anúncio          — terminou de falar
  //   'descarte' { tipo, dados }  — a fila recusou o evento (cheia, boas-vindas em excesso)
  //   'live'     { noAr, info }   — a live conectou ou caiu
  const eventos = new EventEmitter();
  const emitir = (nome, dados) => {
    try {
      eventos.emit(nome, dados);
    } catch (e) {
      log('teddy', `erro num ouvinte de "${nome}": ${e.message}`); // um extra com defeito não derruba a live
    }
  };

  const queue = new ThankQueue({
    ...opcoesFila,
    // Fala interrompida pelo operador: o card sai da tela e a cena volta para a dança
    onInterrompido: (a) => {
      // O card do desafio sai de vez: sem fechar a janela junto, alguém venceria um desafio
      // que ninguém mais vê
      if (a.type === 'challenge') sessao.cancelarDesafio('o anúncio foi interrompido');
      overlay.broadcast({ type: 'ocultar_card' });
      overlay.atualizarConfig();
      Promise.resolve(obs.encerrarCenaTemporaria?.()).catch(() => {});
    },
    onAnnounce: (a) => {
      bump();
      if (a.type === 'challenge') sessao.desafioAnunciado(a.trigger);
      overlay.broadcast(a);
      emitir('anuncio', a);
      if (a.celebrationSeconds > 0) {
        obs.celebrate(a.celebrationSeconds); // presentes/marcos: festa
      } else if (a.shareSeconds > 0 && cfg.obs.sceneShare) {
        obs.showTemporary(cfg.obs.sceneShare, a.shareSeconds); // share: brinde de martini no bar
      } else if (a.welcomeSeconds > 0 && cfg.obs.sceneWelcome) {
        obs.showTemporary(cfg.obs.sceneWelcome, a.welcomeSeconds); // entrada: boas-vindas
      } else if (a.moonwalkSeconds > 0 && cfg.obs.sceneMoonwalk) {
        obs.showTemporary(cfg.obs.sceneMoonwalk, a.moonwalkSeconds); // rajada de likes: moonwalk
      } else if (a.talkSeconds > 0 && cfg.obs.sceneTalk) {
        obs.showTemporary(cfg.obs.sceneTalk, a.talkSeconds); // follows/comentários/ocioso: urso falando
      }
    },
    // O ocioso conta a partir do FIM da fala, não do começo: senão o tempo que o Teddy
    // passou falando entra na conta e ele emenda "tá todo mundo quieto" logo depois de
    // uma fala longa (quanto mais longa a frase da IA, mais cedo o ocioso dispara).
    onDone: (a) => {
      bump();
      if (a.type === 'challenge') sessao.desafioTerminouDeAnunciar();
      emitir('fim', a);
    },
  });

  /** Põe na fila e avisa os ouvintes se ela recusar (nenhum descarte some sem rastro). */
  const enfileirar = (ev) => {
    const entrou = queue.push(ev);
    if (!entrou) emitir('descarte', { tipo: ev.type, dados: ev });
    return entrou;
  };

  // ===== Meta da live (barra de progresso no overlay) =====
  const metaBroadcast = () => {
    const progresso = sessao.progressoMeta();
    if (progresso) overlay.broadcast(progresso);
  };
  const somarMeta = (valor) => {
    const batida = sessao.somarMeta(valor);
    if (batida) enfileirar({ type: 'meta', metaTipo: cfg.meta.type, alvo: batida.alvo, value: batida.valor });
    if (sessao.metaAtiva) metaBroadcast();
  };

  // ===== Memória de espectadores (opcional; ligada pelas extras) =====
  /** @type {any} */
  let memoria = null;
  /** Liga a memória (null desliga). Comandos e retorno passam a ser decididos aqui. */
  function usarMemoria(m) {
    memoria = m;
    m?.on('esquecido', (chave) => {
      // Esqueceu: nada pendente dessa pessoa pode sair depois (nem o que já está falando).
      // Vale também para a confirmação de um !lembrar anterior: "vou lembrar de você" depois
      // do !esquecer diria o contrário do que aconteceu.
      queue.descartar((ev) => ev.chaveMemoria === chave);
      const ap = queue.apresentacao;
      if (ap && ap.announcement.type === 'retorno' && ap.announcement.chaveMemoria === chave) queue.interromper(ap.id);
    });
  }
  const presenca = (ev) => {
    try {
      memoria?.registrarPresenca(ev.idNum);
    } catch (e) {
      log('memoria', `erro ao registrar presença: ${e.message}`);
    }
  };

  // Estado entregue na hora a um overlay que conectar (ou recarregar) no meio da live
  overlay.definirEstado(() => [sessao.progressoMeta(), sessao.desafioParaOverlay()].filter(Boolean));

  /** Liga os eventos de uma fonte (TikTok real ou simulador) à sessão e à fila. */
  function ligarTikTok(tiktok) {
    tiktok.on('gift', (g) => {
      emitir('evento', { tipo: 'gift', dados: g });
      presenca(g);
      bump();
      enfileirar({ type: 'gift', ...g });
      if (cfg.meta.type === 'coins' && g.valorConhecido !== false) somarMeta(g.coins || 0);
    });
    tiktok.on('follow', (f) => {
      emitir('evento', { tipo: 'follow', dados: f });
      presenca(f);
      bump();
      if (!sessao.primeiraVez('follow', f)) return;
      if (cfg.thankFollows) enfileirar({ type: 'follow', ...f });
      if (cfg.meta.type === 'followers') somarMeta(1);
    });
    tiktok.on('share', (s) => {
      emitir('evento', { tipo: 'share', dados: s });
      presenca(s);
      bump();
      if (sessao.primeiraVez('share', s)) enfileirar({ type: 'share', ...s });
    });
    // Boas-vindas só 1 a cada N entradas (lives movimentadas têm MUITAS entradas).
    // Entrar na sala NÃO conta como interação para o ocioso: numa live com gente entrando o
    // tempo todo, o Teddy nunca puxava papo, mesmo com o chat parado.
    tiktok.on('join', (j) => {
      emitir('evento', { tipo: 'join', dados: j });
      // Quem pediu para ser lembrado e voltou em outra live ganha o "olha quem voltou" (fura
      // o 1-a-cada-N). Uma decisão só: ou retorno, ou a entrada comum. WELCOME_EVERY=0
      // continua desligando todas as boas-vindas.
      let retorno = null;
      try {
        retorno = memoria?.aoEntrar(j.idNum) ?? null;
      } catch (e) {
        log('memoria', `erro ao consultar retorno: ${e.message}`);
      }
      if (cfg.welcomeEvery <= 0) return;
      if (retorno) enfileirar({ type: 'retorno', user: j.user, vezes: retorno.vezes, chaveMemoria: retorno.chave });
      else if (sessao.deveDarBoasVindas()) enfileirar({ type: 'join', ...j });
    });
    tiktok.on('likes', (l) => {
      emitir('evento', { tipo: 'likes', dados: l });
      bump();
      if (cfg.thankLikes) enfileirar({ type: 'likes', ...l });
    });
    // Comemora marcos de espectadores (10, 20, 30... conforme MILESTONE_EVERY)
    tiktok.on('milestone', (m) => {
      emitir('evento', { tipo: 'milestone', dados: m });
      bump();
      enfileirar({ type: 'milestone', ...m });
    });
    tiktok.on('comment', (c) => {
      // !lembrar / !esquecer: tratados ANTES de tudo (não vão para a IA, o desafio, os
      // contadores nem o log de chat)
      let comando = null;
      try {
        comando = memoria?.tratarComando(c) ?? null;
      } catch (e) {
        log('memoria', `erro no comando: ${e.message}`);
      }
      if (comando) {
        if (comando.recusado) log('memoria', `!${comando.acao} recusado: ${comando.recusado}`);
        else enfileirar({ type: 'memoria', user: c.user, resultado: comando.resultado, chaveMemoria: comando.chave });
        return;
      }
      emitir('evento', { tipo: 'comment', dados: c });
      presenca(c);
      bump();
      log('chat', cfg.logChat ? `${c.user}: ${paraLog(c.text)}` : `${c.user} comentou`);
      // Aqui, e não junto da resposta: o aviso tem que sair com a IA desligada, lenta ou fora do ar
      if (pedeAjuda(c.text)) avisarSofrimento(c.user);
      // Desafio-relâmpago: o primeiro comentário que for só o gatilho vence
      if (sessao.comentarioVenceDesafio(c.text)) {
        log('desafio', `🏆 vencedor: ${c.user}`);
        overlay.atualizarConfig(); // o card do desafio encerrado sai já, não no próximo tick de 20s
        enfileirar({ type: 'challenge_win', ...c });
        return; // o campeão já ganha o anúncio; não precisa da resposta normal da IA
      }
      if (sessao.deveResponderComentario(tiktok.currentViewers)) enfileirar({ type: 'comment', ...c });
    });
    tiktok.on('connected', (info) => {
      if (sessao.conectou(info)) metaBroadcast();
      // Só a live real com sala conhecida conta para a memória (simulador nunca)
      memoria?.definirSala(info.mode === 'live' && info.roomId ? info.roomId : null);
      liveNoAr = true;
      emitir('live', { noAr: true, info });
      bump(); // o ocioso conta a partir da (re)conexão, não de antes da queda
      log('teddy', `TikTok conectado (${info.mode})`);
    });
    tiktok.on('disconnected', () => {
      liveNoAr = false;
      emitir('live', { noAr: false });
      sessao.desconectou();
      // O que ainda não começou a ser falado e só faz sentido com público sai da fila. Um
      // desafio em preparo na hora da queda era anunciado para ninguém e abria a janela.
      queue.descartar((ev) => ['challenge', 'idle', 'coletiva'].includes(ev.type));
      overlay.atualizarConfig(); // desafio cancelado: o card dele não pode ficar na tela
      log('teddy', 'TikTok desconectado: falas de engajamento e desafios em pausa até a live voltar');
    });
  }

  /** Timer do desafio: lança um, se for um momento tranquilo. `sortear` só para testes. */
  function tickDesafio(sortear = () => DESAFIOS[Math.floor(Math.random() * DESAFIOS.length)]) {
    if (queue.pausada) return false;
    if (!sessao.podeLancarDesafio({ liveNoAr, filaOcupada: queue.size > 0 || queue.busy })) return false;
    const d = sortear();
    sessao.desafioLancado();
    bump();
    enfileirar({ type: 'challenge', trigger: d.trigger, anuncio: d.anuncio, windowSec: cfg.challenge.windowSec });
    log('desafio', `lançado: "${d.trigger}" (a janela abre quando o Teddy anunciar)`);
    return true;
  }

  /** Timer do ocioso: se ninguém interagir por IDLE_PROMPT_SECONDS, o Teddy puxa papo. */
  function tickOcioso() {
    if (cfg.idlePromptSeconds <= 0) return false;
    if (queue.pausada || !liveNoAr || queue.size > 0 || queue.busy) return false;
    if (agora() - ultimaAtividade < cfg.idlePromptSeconds * 1000) return false;
    bump();
    enfileirar({ type: 'idle' });
    return true;
  }

  /** Timer de 20s: barra da meta e configuração do overlay (a IA pode ter caído ou voltado). */
  function tickOverlay() {
    metaBroadcast();
    overlay.atualizarConfig();
  }

  return {
    queue,
    eventos,
    enfileirar,
    ligarTikTok,
    usarMemoria,
    tickDesafio,
    tickOcioso,
    tickOverlay,
    get liveNoAr() {
      return liveNoAr;
    },
  };
}
