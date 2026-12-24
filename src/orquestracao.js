// Ligação entre as peças: eventos do TikTok -> sessão -> fila -> overlay/OBS.
// Separada do index.js (que só cria as peças, os timers e o encerramento) para poder ser
// testada com eventos exatos — o simulador é aleatório demais para provar, por exemplo,
// que o vencedor do desafio e a meta são anunciados.
import { config, log, paraLog } from './config.js';
import { DESAFIOS } from './desafio.js';
import { ThankQueue } from './queue.js';

/**
 * @param {{
 *   sessao: import('./sessao.js').SessaoLive,
 *   overlay: { broadcast: (m: any) => void, atualizarConfig: () => void, definirEstado: (fn: () => any[]) => void },
 *   obs: { celebrate: (s: number) => any, showTemporary: (cena: string, s: number) => any },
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

  const queue = new ThankQueue({
    ...opcoesFila,
    onAnnounce: (a) => {
      bump();
      if (a.type === 'challenge') sessao.desafioAnunciado(a.trigger);
      overlay.broadcast(a);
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
    },
  });

  // ===== Meta da live (barra de progresso no overlay) =====
  const metaBroadcast = () => {
    const progresso = sessao.progressoMeta();
    if (progresso) overlay.broadcast(progresso);
  };
  const somarMeta = (valor) => {
    const batida = sessao.somarMeta(valor);
    if (batida) queue.push({ type: 'meta', metaTipo: cfg.meta.type, alvo: batida.alvo, value: batida.valor });
    if (sessao.metaAtiva) metaBroadcast();
  };

  // Estado entregue na hora a um overlay que conectar (ou recarregar) no meio da live
  overlay.definirEstado(() => [sessao.progressoMeta(), sessao.desafioParaOverlay()].filter(Boolean));

  /** Liga os eventos de uma fonte (TikTok real ou simulador) à sessão e à fila. */
  function ligarTikTok(tiktok) {
    tiktok.on('gift', (g) => {
      bump();
      queue.push({ type: 'gift', ...g });
      if (cfg.meta.type === 'coins' && g.valorConhecido !== false) somarMeta(g.coins || 0);
    });
    tiktok.on('follow', (f) => {
      bump();
      if (!sessao.primeiraVez('follow', f)) return;
      if (cfg.thankFollows) queue.push({ type: 'follow', ...f });
      if (cfg.meta.type === 'followers') somarMeta(1);
    });
    tiktok.on('share', (s) => {
      bump();
      if (sessao.primeiraVez('share', s)) queue.push({ type: 'share', ...s });
    });
    // Boas-vindas só 1 a cada N entradas (lives movimentadas têm MUITAS entradas).
    // Entrar na sala NÃO conta como interação para o ocioso: numa live com gente entrando o
    // tempo todo, o Teddy nunca puxava papo, mesmo com o chat parado.
    tiktok.on('join', (j) => {
      if (sessao.deveDarBoasVindas()) queue.push({ type: 'join', ...j });
    });
    tiktok.on('likes', (l) => {
      bump();
      if (cfg.thankLikes) queue.push({ type: 'likes', ...l });
    });
    // Comemora marcos de espectadores (10, 20, 30... conforme MILESTONE_EVERY)
    tiktok.on('milestone', (m) => {
      bump();
      queue.push({ type: 'milestone', ...m });
    });
    tiktok.on('comment', (c) => {
      bump();
      log('chat', cfg.logChat ? `${c.user}: ${paraLog(c.text)}` : `${c.user} comentou`);
      // Desafio-relâmpago: o primeiro comentário que for só o gatilho vence
      if (sessao.comentarioVenceDesafio(c.text)) {
        log('desafio', `🏆 vencedor: ${c.user}`);
        queue.push({ type: 'challenge_win', ...c });
        return; // o campeão já ganha o anúncio; não precisa da resposta normal da IA
      }
      if (sessao.deveResponderComentario(tiktok.currentViewers)) queue.push({ type: 'comment', ...c });
    });
    tiktok.on('connected', (info) => {
      if (sessao.conectou(info)) metaBroadcast();
      liveNoAr = true;
      bump(); // o ocioso conta a partir da (re)conexão, não de antes da queda
      log('teddy', `TikTok conectado (${info.mode})`);
    });
    tiktok.on('disconnected', () => {
      liveNoAr = false;
      sessao.desconectou();
      log('teddy', 'TikTok desconectado: falas de engajamento e desafios em pausa até a live voltar');
    });
  }

  /** Timer do desafio: lança um, se for um momento tranquilo. `sortear` só para testes. */
  function tickDesafio(sortear = () => DESAFIOS[Math.floor(Math.random() * DESAFIOS.length)]) {
    if (!sessao.podeLancarDesafio({ liveNoAr, filaOcupada: queue.size > 0 || queue.busy })) return false;
    const d = sortear();
    sessao.desafioLancado();
    bump();
    queue.push({ type: 'challenge', trigger: d.trigger, anuncio: d.anuncio, windowSec: cfg.challenge.windowSec });
    log('desafio', `lançado: "${d.trigger}" (a janela abre quando o Teddy anunciar)`);
    return true;
  }

  /** Timer do ocioso: se ninguém interagir por IDLE_PROMPT_SECONDS, o Teddy puxa papo. */
  function tickOcioso() {
    if (cfg.idlePromptSeconds <= 0) return false;
    if (!liveNoAr || queue.size > 0 || queue.busy) return false;
    if (agora() - ultimaAtividade < cfg.idlePromptSeconds * 1000) return false;
    bump();
    queue.push({ type: 'idle' });
    return true;
  }

  /** Timer de 20s: barra da meta e configuração do overlay (a IA pode ter caído ou voltado). */
  function tickOverlay() {
    metaBroadcast();
    overlay.atualizarConfig();
  }

  return {
    queue,
    ligarTikTok,
    tickDesafio,
    tickOcioso,
    tickOverlay,
    get liveNoAr() {
      return liveNoAr;
    },
  };
}
