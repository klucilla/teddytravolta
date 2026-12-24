// Simulador: uma live falsa com eventos variados (presentes, comentários, entradas,
// rajadas, momentos calmos) para testar tudo sem estar ao vivo. Emite os eventos já no
// formato normalizado — por isso ele NÃO pega mudança de formato da biblioteca do TikTok
// (para isso existe o test/tiktok-mapeamento.test.js).
import { config, log } from './config.js';
import { DESAFIOS } from './desafio.js';

// Nomes claramente fictícios (handles de chat), para o simulador e demonstrações
export const SIM_NAMES = [
  'DiscoFan42', 'LunaDaPista', 'DJ Aurora', 'TeddyFan', 'ReiDoMoonwalk',
  'GrooveMaster70', 'BailarinaNeon 💃', 'SrGroove', 'FunkyBoots 🕺', 'MissDiscoBall',
  'CapitaoBaile', 'NoiteDourada', 'VinilVoador', 'EstrelaDaPista ⭐', 'FebreDeSabado',
  'BolaEspelhada 🪩', 'PassinhoRetro', 'GiraGlobo', 'BrilhoNeon', 'TravoltinhaBR',
];

const SIM_GIFTS_SMALL = [
  { name: 'Rosa', coins: 1 },
  { name: 'TikTok', coins: 1 },
  { name: 'GG', coins: 1 },
  { name: 'Coração', coins: 5 },
  { name: 'Dedos', coins: 5 },
  { name: 'Perfume', coins: 20 },
  { name: 'Mãozinha', coins: 9 },
  { name: 'Boné', coins: 99 },
];

const SIM_GIFTS_BIG = [
  { name: 'Disco Ball', coins: 100 },
  { name: 'Coroa', coins: 199 },
  { name: 'Galáxia', coins: 1000 },
  { name: 'Leão', coins: 500 },
  { name: 'Foguete', coins: 1500 },
  { name: 'Carro Esportivo', coins: 2000 },
];

export const SIM_COMMENTS = [
  'manda um salve pra zona leste!',
  'esse urso dança demais kkkk',
  'boa noite Teddy!',
  'qual a música que tá tocando?',
  'o Teddy é brabo no disco',
  'manda um oi pra minha mãe!',
  'tô viciado nessa live',
  'faz o moonwalk de novo!',
  'de onde você é Teddy?',
  'esse terno branco é icônico 🤍',
  'primeira vez aqui, amei!',
  'bom dia do interior de SP',
  'manda um alô pro pessoal de Portugal',
  'qual seu filme favorito?',
  'esse bar tem caipirinha? 😂',
  'já virei fã desse urso',
  'toca um funknejo aí',
  'que horas acaba a live?',
  '🌹',
  'TRAVOLTA',
  'TEDDY é o melhor!!! 🕺',
];

// Seguidores novos: na live real quem já seguiu não segue de novo, então cada follow do
// simulador é de uma pessoa diferente. Prefixo + sufixo = 144 nomes, todos fictícios.
const NOME_INICIO = ['Disco', 'Groove', 'Neon', 'Funky', 'Vinil', 'Globo', 'Baile', 'Passinho', 'Brilho', 'Swing', 'Pista', 'Boogie'];
const NOME_FIM = ['Dourado', 'Prateado', 'Retro', 'Estelar', 'Noturno', 'Espelhado', 'Giratorio', 'Cintilante', 'Veloz', 'Elegante', 'Radiante', 'Animado'];

/** Nome do n-ésimo seguidor novo (0, 1, 2...): nunca repete; depois de 144 ganha um número. */
export function nomeDeSeguidor(n) {
  const total = NOME_INICIO.length * NOME_FIM.length;
  const i = n % total;
  const volta = Math.floor(n / total);
  // Anda nas duas listas ao mesmo tempo, para nomes seguidos não começarem todos iguais
  const inicio = NOME_INICIO[i % NOME_INICIO.length];
  const fim = NOME_FIM[(i + Math.floor(i / NOME_INICIO.length)) % NOME_FIM.length];
  return `${inicio}${fim}${volta > 0 ? volta + 1 : ''}`;
}

const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];
const rand = (min, max) => min + Math.floor(Math.random() * (max - min + 1));
const embaralhar = (arr) => {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = rand(0, i);
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
};
const repetir = (n, tipo) => Array(n).fill(tipo);

// Mesmo formato da live real (normalizarPessoa). idNum fica null de propósito: só id numérico
// do TikTok entra na memória de espectadores, e o simulador não pode alimentá-la.
const pessoa = (nome) => ({ user: nome, id: `sim-${nome}`, idNum: null });

// Meta de seguidores: até este alvo o simulador ajusta o número de follows para a barra
// encher em uns 10 minutos. Acima disso seria uma enxurrada de follows sem nada mais.
const META_MAX_SEGUIDORES = 12;

// Desafio: quanto antes do horário a pista acalma, para a fila estar vazia na hora (o Teddy só
// lança desafio com a fila vazia), e quando entra o comentário que mostra que há gente no chat
// (o diretor automático só lança com o chat "morno").
const CALMA_ANTES_MS = 75000;
const COMENTARIO_ANTES_MS = 35000;
// Com CHALLENGE_EVERY_MIN baixo, responder a todos deixaria só desafio na tela.
const DESAFIO_INTERVALO_MIN_MS = 4 * 60000;

/** O que está desligado na configuração e por isso não aparece no simulador. */
function avisarDesligados() {
  const metaLonge =
    (config.meta.type === 'followers' && config.meta.target > META_MAX_SEGUIDORES) ||
    (config.meta.type === 'coins' && config.meta.target > 5000);
  const avisos = [
    !config.thankFollows && 'agradecer follow (THANK_FOLLOWS)',
    !config.thankLikes && 'moonwalk por likes (THANK_LIKES)',
    !(config.llm.enabled && config.llm.comments) && 'resposta ao chat (LLM_ENABLED e LLM_COMMENTS)',
    config.welcomeEvery <= 0 && 'boas-vindas (WELCOME_EVERY)',
    config.idlePromptSeconds <= 0 && 'puxar papo no silêncio (IDLE_PROMPT_SECONDS)',
    config.challenge.everyMin <= 0 && 'desafio-relâmpago (CHALLENGE_EVERY_MIN)',
  ].filter(Boolean);
  if (avisos.length > 0) log('tiktok', `(simulador) desligado no .env, não vai aparecer: ${avisos.join(', ')}`);
  if (metaLonge) {
    log('tiktok', `(simulador) a meta de ${config.meta.target} demora a bater aqui; para conferir a cena, teste com um META_TARGET menor`);
  }
}

/**
 * Liga o simulador. Devolve { parar } — depois de parado, nada mais é emitido.
 *
 * As situações saem de um baralho embaralhado, não de um sorteio solto: cada volta do baralho
 * (uns 8 minutos) passa por TODOS os recursos. Com o sorteio, 10 minutos de teste terminavam
 * sem a meta batida em 2 de cada 3 execuções, e o desafio quase nunca tinha vencedor.
 * @param {{
 *   emitir: (tipo: string, dados: any) => void,
 *   atualizarEspectadores: (n: number) => void,
 *   espectadoresAtuais: () => number,
 * }} ganchos
 */
export function iniciarSimulador({ emitir, atualizarEspectadores, espectadoresAtuais }) {
  let parado = false;
  const timers = new Set(); // todos os pendentes, para o parar() cancelar
  const agendar = (fn, ms) => {
    const t = setTimeout(() => {
      timers.delete(t);
      if (!parado) fn();
    }, ms);
    timers.add(t);
    return t;
  };
  const cancelar = (t) => {
    clearTimeout(t);
    timers.delete(t);
  };

  let seguidores = 0;
  const novoSeguidor = () => emitir('follow', pessoa(nomeDeSeguidor(seguidores++)));

  // Follows por volta do baralho: 1 avulso + ondas que somam o que falta para a meta
  const metaSeguidores = config.meta.type === 'followers' ? Math.min(config.meta.target, META_MAX_SEGUIDORES) : 5;
  const ondas = metaSeguidores > 5 ? 3 : 2;
  const tamanhoDaOnda = Math.max(2, Math.ceil((metaSeguidores - 1) / ondas));

  // Entradas por grupo: somadas às das rajadas, passam de WELCOME_EVERY umas duas vezes por volta
  // (a fila descarta boas-vindas quando está cheia, então uma vez só às vezes não aparecia)
  const tamanhoDoGrupo = Math.min(8, Math.max(1, Math.ceil(config.welcomeEvery / 3)));

  const novoBaralho = () => {
    const cartas = embaralhar([
      ...repetir(4, 'comment'),
      ...repetir(2, 'gift_small'),
      ...repetir(ondas, 'onda_follows'),
      ...repetir(2, 'join'),
      ...repetir(2, 'rajada'),
      'follow',
      'share',
      'likes',
      'gift_big',
    ]);
    // O momento calmo vem sempre depois de um comentário: atrás de uma onda ou rajada, o
    // silêncio seria gasto esvaziando a fila. (As cartas saem do fim para o começo.)
    const comentarios = cartas.flatMap((c, i) => (c === 'comment' ? [i] : []));
    cartas.splice(pick(comentarios), 0, 'calmo');
    return cartas;
  };
  let baralho = [];

  // Presente grande: com a meta em coins, o primeiro já é um que chega nela (se houver)
  let primeiroGrande = true;
  const presenteGrande = () => {
    let opcoes = SIM_GIFTS_BIG;
    if (primeiroGrande && config.meta.type === 'coins') {
      const bastam = SIM_GIFTS_BIG.filter((g) => g.coins >= config.meta.target);
      opcoes = bastam.length > 0 ? bastam : [SIM_GIFTS_BIG.reduce((a, b) => (b.coins > a.coins ? b : a))];
    }
    primeiroGrande = false;
    return pick(opcoes);
  };

  const presente = (quem, g, repeat = 1) =>
    emitir('gift', { ...pessoa(quem), giftName: g.name, coins: g.coins * repeat, repeatCount: repeat, valorConhecido: true });

  /** Emite uma situação e devolve quanto esperar (ms) até a próxima. */
  const acontecer = (tipo) => {
    switch (tipo) {
      case 'comment':
        emitir('comment', { ...pessoa(pick(SIM_NAMES)), text: pick(SIM_COMMENTS) });
        break;
      case 'follow':
        novoSeguidor();
        break;
      case 'onda_follows':
        log('tiktok', `(simulador) onda de ${tamanhoDaOnda} seguidores novos`);
        for (let i = 0; i < tamanhoDaOnda; i++) novoSeguidor();
        break;
      case 'join':
        for (const nome of embaralhar(SIM_NAMES).slice(0, tamanhoDoGrupo)) emitir('join', pessoa(nome));
        break;
      case 'share':
        emitir('share', pessoa(pick(SIM_NAMES)));
        break;
      case 'likes':
        // Na live real este evento só sai quando a pessoa junta LIKES_THRESHOLD likes
        emitir('likes', { ...pessoa(pick(SIM_NAMES)), count: config.likesThreshold + rand(0, 70) });
        break;
      case 'gift_small': {
        const g = pick(SIM_GIFTS_SMALL);
        presente(pick(SIM_NAMES), g, g.coins <= 5 && Math.random() < 0.4 ? rand(2, 9) : 1);
        break;
      }
      case 'gift_big':
        presente(pick(SIM_NAMES), presenteGrande());
        break;
      case 'rajada': {
        // A galera chegando de uma vez (testa prioridade, descarte de boas-vindas e, com o
        // diretor ligado, as boas-vindas coletivas: 5 entradas em 2 minutos)
        const chegando = embaralhar(SIM_NAMES).slice(0, rand(5, 8));
        log('tiktok', `(simulador) rajada — ${chegando.length} entradas + um presentão`);
        for (const nome of chegando) emitir('join', pessoa(nome));
        presente(pick(SIM_NAMES), { name: 'Coroa', coins: 199 });
        return rand(10, 16) * 1000;
      }
      case 'calmo': {
        // Silêncio longo -> o Teddy puxa papo. O ocioso conta a partir do FIM da última fala,
        // então a pausa tem uma folga além de IDLE_PROMPT_SECONDS (com 45s fixos, muitas vezes
        // o silêncio acabava antes de ele falar).
        const seg = (config.idlePromptSeconds > 0 ? Math.min(config.idlePromptSeconds, 120) : 30) + rand(30, 40);
        log('tiktok', `(simulador) momento calmo — ~${seg}s de silêncio`);
        return seg * 1000;
      }
    }
    // Pausa entre eventos: dá tempo do Teddy preparar e falar a frase inteira. Mais curta que
    // isto, com falas longas a fila nunca esvaziava, e sem fila vazia não há desafio nem ocioso.
    return rand(13, 22) * 1000;
  };

  let timerLoop = null;
  let ultima = '';
  const proximo = () => {
    if (baralho.length === 0) baralho = novoBaralho();
    ultima = baralho.pop();
    const espera = acontecer(ultima);
    // Audiência sobe aos poucos até uns 35 e depois oscila (alimenta os marcos e o ajuste de
    // comentários por público). Antes só subia: em meia hora eram marcos a cada minuto.
    const n = espectadoresAtuais();
    atualizarEspectadores(Math.max(4, n + (n > 35 ? rand(-6, 2) : rand(-1, 4))));
    timerLoop = agendar(proximo, espera);
  };

  // ===== Desafio-relâmpago =====
  // Quem lança é o Teddy, a cada CHALLENGE_EVERY_MIN, e só com a fila vazia. O simulador não
  // sabe qual foi sorteado, então faz o que uma plateia animada faria: acalma antes da hora e,
  // depois do anúncio, quatro pessoas arriscam cada uma um dos gatilhos conhecidos. A janela
  // só abre quando o Teddy anuncia; quem acertar o gatilho vence, os outros são chat comum.
  const inicio = Date.now();
  const cadaDesafio = config.challenge.everyMin * 60000;
  const intervalo = cadaDesafio > 0 ? cadaDesafio * Math.ceil(DESAFIO_INTERVALO_MIN_MS / cadaDesafio) : 0;
  let desafios = 0;

  const agendarDesafio = () => {
    if (intervalo <= 0) return;
    const hora = inicio + ++desafios * intervalo;
    agendar(() => horaDoDesafio(hora), hora - CALMA_ANTES_MS - Date.now());
  };

  const horaDoDesafio = (hora) => {
    log('tiktok', '(simulador) a pista acalma para o desafio-relâmpago');
    cancelar(timerLoop); // a próxima situação do baralho espera o desafio passar
    if (ultima === 'calmo') baralho.push('calmo'); // o silêncio foi interrompido: fica para depois
    const em = (ms, fn) => agendar(fn, hora + ms - Date.now());

    em(-COMENTARIO_ANTES_MS, () => emitir('comment', { ...pessoa(pick(SIM_NAMES)), text: pick(SIM_COMMENTS) }));

    // Sempre dentro da janela do desafio, mesmo com um CHALLENGE_WINDOW_SEC curto
    const janela = config.challenge.windowSec;
    const primeira = Math.min(20, 5 + janela / 3) * 1000;
    const entre = Math.min(4, janela / 10) * 1000;
    let fim = primeira;
    // O primeiro sempre tem resposta (é o que o dono quer conferir); depois, 1 em cada 4 expira
    if (desafios === 1 || Math.random() >= 0.25) {
      const pessoas = embaralhar(SIM_NAMES);
      embaralhar(DESAFIOS).forEach((d, i) => {
        em(primeira + i * entre, () => emitir('comment', { ...pessoa(pessoas[i]), text: d.trigger }));
      });
      fim += DESAFIOS.length * entre;
    } else {
      em(primeira, () => log('tiktok', '(simulador) desta vez ninguém responde: o desafio expira sem vencedor'));
    }
    timerLoop = agendar(proximo, hora + fim + 15000 - Date.now());
    agendarDesafio();
  };

  avisarDesligados();
  // Rajada inicial para feedback imediato, depois entra no baralho
  agendar(() => {
    presente('TeddyFan', { name: 'Rosa', coins: 1 });
    presente('LunaDaPista', { name: 'Disco Ball', coins: 100 });
    emitir('comment', { ...pessoa('ReiDoMoonwalk'), text: 'faz o moonwalk!' });
    atualizarEspectadores(8);
  }, 1500);
  timerLoop = agendar(proximo, 8000);
  agendarDesafio();

  return {
    parar() {
      parado = true;
      for (const t of timers) clearTimeout(t);
      timers.clear();
    },
  };
}
