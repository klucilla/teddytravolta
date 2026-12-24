// Simulador: uma live falsa com eventos variados (presentes, comentários, entradas,
// rajadas, momentos calmos) para testar tudo sem estar ao vivo. Emite os eventos já no
// formato normalizado — por isso ele NÃO pega mudança de formato da biblioteca do TikTok
// (para isso existe o test/tiktok-mapeamento.test.js).
import { log } from './config.js';

// Nomes claramente fictícios (handles de chat), para o simulador e demonstrações
const SIM_NAMES = [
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

const SIM_COMMENTS = [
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

const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];
const rand = (min, max) => min + Math.floor(Math.random() * (max - min + 1));

// Sorteio ponderado: [{ tipo, peso }] -> tipo (mais peso = mais provável)
function weightedPick(opcoes) {
  const total = opcoes.reduce((s, o) => s + o.peso, 0);
  let r = Math.random() * total;
  for (const o of opcoes) {
    if ((r -= o.peso) < 0) return o.tipo;
  }
  return opcoes[0].tipo;
}

/**
 * Liga o simulador. Devolve { parar } — depois de parado, nada mais é emitido.
 * @param {{
 *   emitir: (tipo: string, dados: any) => void,
 *   atualizarEspectadores: (n: number) => void,
 *   espectadoresAtuais: () => number,
 * }} ganchos
 */
export function iniciarSimulador({ emitir, atualizarEspectadores, espectadoresAtuais }) {
  let parado = false;
  let timerLoop = null;
  let timerInicio = null;

  // Pesos relativos de cada situação (mais peso = acontece com mais frequência)
  const EVENTOS = [
    { tipo: 'comment', peso: 30 },
    { tipo: 'gift_small', peso: 20 },
    { tipo: 'follow', peso: 14 },
    { tipo: 'join', peso: 14 },
    { tipo: 'share', peso: 8 },
    { tipo: 'likes', peso: 7 },
    { tipo: 'gift_big', peso: 5 },
  ];

  const emitirEvento = (tipo) => {
    switch (tipo) {
      case 'comment':
        emitir('comment', { user: pick(SIM_NAMES), text: pick(SIM_COMMENTS) });
        break;
      case 'follow':
        emitir('follow', { user: pick(SIM_NAMES) });
        break;
      case 'join':
        emitir('join', { user: pick(SIM_NAMES) });
        break;
      case 'share':
        emitir('share', { user: pick(SIM_NAMES) });
        break;
      case 'likes':
        emitir('likes', { user: pick(SIM_NAMES), count: 30 + rand(0, 90) });
        break;
      case 'gift_small': {
        const g = pick(SIM_GIFTS_SMALL);
        const repeat = g.coins <= 5 && Math.random() < 0.4 ? rand(1, 9) : 1;
        emitir('gift', { user: pick(SIM_NAMES), giftName: g.name, coins: g.coins * repeat, repeatCount: repeat });
        break;
      }
      case 'gift_big': {
        const g = pick(SIM_GIFTS_BIG);
        emitir('gift', { user: pick(SIM_NAMES), giftName: g.name, coins: g.coins, repeatCount: 1 });
        break;
      }
    }
  };

  // Loop auto-agendado: o intervalo varia, com momentos calmos e rajadas ocasionais.
  const proximo = () => {
    if (parado) return;
    const sorte = Math.random();
    let espera;
    if (sorte < 0.12) {
      // MOMENTO CALMO: silêncio longo -> o Teddy puxa papo (fala de ocioso)
      const seg = rand(45, 65);
      log('tiktok', `(simulador) momento calmo — ~${seg}s de silêncio`);
      espera = seg * 1000;
    } else if (sorte < 0.22) {
      // RAJADA: a galera chegando de uma vez (testa prioridade + descarte de boas-vindas)
      const n = rand(4, 8);
      log('tiktok', `(simulador) rajada — ${n} entradas + um presentão`);
      for (let i = 0; i < n; i++) emitir('join', { user: pick(SIM_NAMES) });
      emitir('gift', { user: pick(SIM_NAMES), giftName: 'Coroa', coins: 199, repeatCount: 1 });
      espera = rand(10, 16) * 1000;
    } else {
      // EVENTO NORMAL — pausa maior entre eventos dá tempo do Teddy falar a frase inteira
      emitirEvento(weightedPick(EVENTOS));
      espera = rand(9, 18) * 1000;
    }
    // Espectadores sobem aos poucos (alimenta os marcos e o ajuste dinâmico de comentários)
    atualizarEspectadores(espectadoresAtuais() + rand(1, 4));
    timerLoop = setTimeout(proximo, espera);
  };

  // Rajada inicial para feedback imediato, depois entra no loop variado
  // (guardado para o stop() cancelar: antes ele ainda emitia presentes depois de parado)
  timerInicio = setTimeout(() => {
    timerInicio = null;
    if (parado) return;
    emitir('gift', { user: 'TeddyFan', giftName: 'Rosa', coins: 1, repeatCount: 1 });
    emitir('gift', { user: 'LunaDaPista', giftName: 'Disco Ball', coins: 100, repeatCount: 1 });
    emitir('comment', { user: 'ReiDoMoonwalk', text: 'faz o moonwalk!' });
    atualizarEspectadores(8);
  }, 1500);
  timerLoop = setTimeout(proximo, 8000);

  return {
    parar() {
      parado = true;
      clearTimeout(timerLoop);
      clearTimeout(timerInicio);
    },
  };
}
