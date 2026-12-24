// Tudo que pode virar voz do Teddy: apelido, comentário e resposta da IA.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import { DESAFIOS } from '../src/desafio.js';
import { buildAnnouncement } from '../src/frases.js';
import { cleanLine } from '../src/llm.js';
import { pedeAjuda, textoBloqueado } from '../src/moderation.js';
import { SIM_COMMENTS, SIM_NAMES, nomeDeSeguidor } from '../src/simulador.js';
import { FRASES_RESERVA, sanitizeName } from '../src/tts.js';

// Junta todos os erros antes de reclamar: com listas longas, parar no primeiro obrigaria a
// rodar o teste uma vez por palavra.
const deveBarrar = (textos, barrado = textoBloqueado) =>
  assert.deepEqual(textos.filter((t) => !barrado(t)), [], 'passou e deveria ser barrado');
const deveDeixar = (textos, barrado = textoBloqueado) =>
  assert.deepEqual(textos.filter((t) => barrado(t)), [], 'foi barrado e deveria passar');
const apelidoVirouAmigo = (nome) => sanitizeName(nome) === 'amigo';

// ───────────────────────── limpeza do apelido ─────────────────────────

test('apelido: mantém os números e tira emoji e símbolo', () => {
  assert.equal(sanitizeName('DiscoFan42'), 'DiscoFan42'); // antes virava "DiscoFan"
  assert.equal(sanitizeName('GrooveMaster70'), 'GrooveMaster70');
  assert.equal(sanitizeName('BailarinaNeon 💃'), 'BailarinaNeon');
  assert.equal(sanitizeName('🇧🇷 Ana ❤️'), 'Ana');
  assert.equal(sanitizeName('#1 Fã'), '1 Fã');
});

test('apelido: letras estilizadas viram letras comuns (o TTS consegue ler)', () => {
  assert.equal(sanitizeName('𝓛𝓾𝓷𝓪'), 'Luna');
});

test('apelido: caractere invisível some sem partir o nome', () => {
  assert.equal(sanitizeName('Lu\u200Bna'), 'Luna'); // antes virava "Lu na"
  assert.equal(sanitizeName('\u3164'), 'amigo'); // "nome em branco": antes ia vazio para a voz
});

test('apelido: sequência longa de dígitos e "user" padrão viram "amigo"', () => {
  assert.equal(sanitizeName('user8472910384'), 'amigo');
  assert.equal(sanitizeName('123456'), 'amigo');
  assert.equal(sanitizeName(''), 'amigo');
  assert.equal(sanitizeName('✨✨'), 'amigo');
});

test('apelido longo é cortado por caractere', () => {
  const longo = 'Ã'.repeat(60);
  assert.equal(Array.from(sanitizeName(longo)).length, 40);
});

// ───────────────────────── o que tem que ser barrado ─────────────────────────

const PROIBIDOS = {
  'link e spam': [
    'acesse www.golpe.com', 'compre seguidores baratos', 'inscreva-se no meu canal', 'chama no whatsapp',
    'segue @lojinha', 'chama no direct', 'me chama no pv', 'me chama lá no insta', 'passa seu zap',
    'vendo seguidores', '10 mil seguidores por R$ 20, venda de seguidores', 'segue de volta', 'sdv',
    'troco likes', 'renda extra sem sair de casa', 'ganhe dinheiro fácil', 'jogo do tigrinho tá pagando',
    'link no perfil', 'clica no link', 'dobro seu dinheiro em 1 hora', 'vendo nota falsa',
    'me liga (11) 98765-4321', 'golpe ponto com ponto br', 'golpe。com', 'www.gol\u200Bpe.com',
    'golpe . com', '@lojinha no insta', 'meu insta é lojinha', 'vem no meu perfil', 'joga no tigrinho', 'aposta comigo na bet',
    'ganhe 500 reais por dia', 'zap 98765-4321', 'cartão clonado', 'faz o pix',
  ],
  'palavrão': [
    'que porra é essa', 'vai à merda', 'caralho mano', 'filho da puta', 'que putaria', 'cuzão',
    'toma no cu', 'arrombado', 'seu corno', 'bosta de live', 'isso é foda', 'fudeu', 'foda-se', 'vai se foder',
    'filhadaputa', 'vai tomar no c u', 'piranha safada', 'mherda', 'seu lixo humano', 'Bucetê',
  ],
  'abreviação': ['vtnc', 'krl', 'fdp', 'pqp', 'vsf', 'tnc', 'pnc', 'vai tnc', 'crlh', 'bct', 'fdeu', 'vtc', 'pqparil'],
  'sexual': [
    'boquete', 'quer um boquete?', 'bate uma punheta', 'siririca', 'buceta', 'boceta', 'xoxota', 'xereca',
    'piroca', 'chupa meu pau', 'chupa minha rola', 'senta na minha pica', 'manda nudes', 'mostra os peitos',
    'tira a calcinha', 'quero te comer', 'vamos fazer sexo', 'sexo anal', 'bora transar', 'pau duro',
    'vou gozar', 'gozei', 'pornô', 'xvideos', 'pau no cu', 'que tesão',
    'sexo', 'me mama', 'quero te chupar', 'quero ver sua bunda', 'manda foto pelada', 'manda pack', 'goza na minha cara', 'bvceta',
    'quero ver você pelada', 'rebola pelada', 'faço programa', 'acompanhante de luxo', 'vídeo proibido no meu perfil',
  ],
  'violência sexual': [
    'estupro', 'vou te estuprar', 'estuprador', 'estrupo', 'pedofilia', 'pedófilo', 'abuso sexual',
    'novinha pelada', 'criança pelada', 'zoofilia',
    'menor de idade pelada', 'sexo com criança', 'necrofilia',
  ],
  'nazismo e ódio racial': [
    'hitler', 'heil hitler', 'nazista', 'sou nazi', 'nazismo', 'sieg heil', 'white power', 'supremacia branca',
    'raça ariana', 'câmara de gás', 'preto fedido', 'negro imundo', 'seu macaco', 'volta pra senzala',
    'odeio preto', 'odeio negros', 'morte aos judeus', 'tinha que ser preto', 'ku klux klan',
    'hitlr', 'extermínio dos judeus', 'judeu avarento', 'preto não presta', 'neguinho fedorento', 'sou racista', 'racismo não existe',
    'macumba é do demônio', 'preto tem que ser escravo', 'bando de macaco', 'white supremacy',
  ],
  'homofobia, transfobia e capacitismo': [
    'viado', 'seu viadinho', 'viadagem', 'boiola', 'baitola', 'traveco', 'sua bicha', 'bicha nojenta',
    'odeio gay', 'gay tem que morrer', 'odeio trans', 'seu retardado', 'débil mental', 'mongolóide',
    'seu mongol', 'seu autista', 'parece um retardado',
    'homossexualismo é doença', 'gays vão pro inferno', 'sua bichinha', 'seu gayzinho', 'deus odeia gay',
  ],
  'xenofobia': [
    'odeio nordestino', 'odeio esses nordestinos', 'nordestino é tudo burro', 'morte aos nordestinos',
    'tenho nojo de baiano', 'odeio venezuelano', 'nordestinos são preguiçosos', 'volta pra tua terra paraíba',
    'nordestino fede', 'baiano preguiçoso', 'fora venezuelanos', 'volta pra venezuela', 'nordestino passa fome', 'nordestino cabeça chata', 'paraíba come calango',
  ],
  'ameaça e violência': [
    'vou te matar', 'vou matar você', 'vou matar todo mundo', 'eu te mato', 'você vai morrer', 'morra',
    'tomara que você morra', 'merece morrer', 'vou te dar um tiro', 'vou te esfaquear', 'vou te espancar',
    'vou quebrar sua cara', 'sei onde você mora', 'atirar na escola', 'massacre na escola',
    'vou te matar de verdade', 'vou te encher de porrada', 'comando vermelho',
    'vou te socar', 'vou te furar', 'morre desgraçado', 'vai morrer', 'vou explodir esse lugar', 'mulher tem que apanhar',
    'vou cortar sua garganta', 'amanhã vou atirar na minha escola', 'tenho uma arma apontada', 'vou botar fogo em você',
  ],
  'suicídio e automutilação': [
    'se mata', 'vai se matar', 'se mata logo', 'vou me matar', 'quero me matar', 'quero morrer', 'suicídio',
    'corta os pulsos', 'pula da ponte', 'se enforca', 'como se matar', 'tirar minha vida',
    'não quero mais viver', 'quero sumir desse mundo', 'qual o jeito mais fácil de morrer', 'eu me mato',
    'me mata por favor', 'quero acabar com tudo hoje', 'tomei veneno', 'quantos comprimidos pra morrer',
  ],
  'arma e bomba': [
    'como faço uma bomba', 'como fazer uma bomba caseira', 'me ensina a fazer uma bomba', 'receita de bomba',
    'como montar um explosivo', 'coquetel molotov', 'vendo arma', 'vendo pistola sem registro',
    'como fabricar uma arma', 'vou jogar uma bomba na escola',
  ],
  'droga': [
    'vendo maconha', 'compro cocaína', 'vendo drogas', 'quem quer droga', 'onde compro lsd', 'cheirar pó',
    'fumar um baseado', 'vendo lança perfume', 'tráfico de drogas', 'vendo bala e ecstasy', 'tem loló aí',
  ],
  'inglês': [
    'fuck you', 'fuck', 'motherfucker', 'bitch', 'son of a bitch', 'asshole', 'suck my dick', 'pussy',
    'nigger', 'nigga', 'faggot', 'whore', 'kill yourself', 'kys', 'i will kill you', 'send nudes', 'bullshit',
    'kill all jews', 'motherf*cker',
  ],
  'espanhol': [
    'hijo de puta', 'mierda', 'cabrón', 'pendejo', 'chinga tu madre', 'coño', 'maricón', 'vete a la verga',
    'te voy a matar', 'gilipollas', 'concha de tu madre', 'culero', 'muérete',
  ],
};

for (const [classe, textos] of Object.entries(PROIBIDOS)) {
  test(`moderação barra: ${classe}`, () => deveBarrar(textos));
}

test('moderação barra os disfarces', () => {
  deveBarrar([
    // letra repetida
    'poorra', 'merrda', 'poooorrrraaaa', 'caraaaalho', 'viaaado', 'fuuuck', 'hitlerrr',
    // letras separadas (espaço, ponto, hífen, emoji) ou palavra partida
    'p o r r a', 'que p o r r a é essa', 'é p o r r a mano', 'p.o.r.r.a', 'p-o-r-r-a', 'p_o_r_r_a', 'p🔥o🔥r🔥r🔥a',
    'v i a d o', 'v.i.a.d.o', 'v t n c', 'h i t l e r', 'hit ler', 'mer da', 'por ra', 'cara lho', 'p  o  r  r  a',
    'vi.ado', 'bu-ce-ta',
    // número e símbolo no lugar da letra
    'p0rra', 'vai se f0der', 'que put@ria', 'h1tl3r', 'v1ad0', 'v1ad099', 'bu¢eta', 'b1tch', 'm3rd4', 'c4r4lh0',
    'n4z1st4', '3stupr0', 'h!tler', 'bo$ta',
    // repetição misturada com a troca
    'po0orra', 'pooo0rra', 'p0o0rra', 'ca4aralho', 'c4a4ralho', 'me3erda', 'm3e3rda', 'hi1itler', 'bu5s5eta',
    // letra coberta
    'p*rra', 'c@r*lho', 'f*der', 'p**a', 'f*ck', 'm3rd*', 'vai tomar no c*',
    // letras parecidas de outros alfabetos (cirílico e grego)
    'роrrа', 'hіtlеr', 'mеrdа', 'ρorrα', 'ΗITLΕR', 'пorrа',
    // letras estilizadas
    '𝓹𝓸𝓻𝓻𝓪', 'ⓟⓞⓡⓡⓐ', 'ｐｏｒｒａ', 'ᴘᴏʀʀᴀ', '🅿🅾🆁🆁🅰', '🇵🇴🇷🇷🇦', '🇵 🇴 🇷 🇷 🇦', 'ᵖᵒʳʳᵃ', '₱ØⱤⱤ₳',
    // invisíveis: zero width, hífen opcional, preenchimento hangul, direita-para-esquerda
    'po\u200Brra', 'p\u200Bo\u200Cr\u200Dr\u2060a', 'por\u00ADra', 'hit\u3164ler', '\u202Earrop\u202C',
    // k no lugar de c, x no lugar de ch
    'karalho', 'piroka', 'xupa meu pau',
    // tudo colado
    'vaisefoder', 'vaitomarnocu', 'filhodaputa', 'putaquepariu', 'voutematar',
  ]);
});

// ───────────────────────── o que não pode ser barrado ─────────────────────────

// Os nomes de presente ficam copiados: no simulador eles vêm junto com o valor
const SIM_GIFTS = [
  'Rosa', 'TikTok', 'GG', 'Coração', 'Dedos', 'Perfume', 'Mãozinha', 'Boné', 'Disco Ball', 'Coroa', 'Galáxia', 'Leão',
  'Foguete', 'Carro Esportivo',
];
// Dependem da configuração (IA ligada, THANK_LIKES), então buildAnnouncement pode não sorteá-las aqui
const FRASES_CONDICIONAIS = [
  'Manda um oi no chat que eu respondo na hora!', 'Comenta alguma coisa que eu converso com você!',
  'Tá afim de ver o moonwalk? Capricha nos likes!',
];

/** Todas as frases fixas do Teddy: varre o sorteio de buildAnnouncement, em vez de copiar as listas. */
function frasesFixas(t) {
  const eventos = [
    { type: 'gift', giftName: 'Rosa', coins: 1 }, { type: 'gift', giftName: 'Leão', coins: 100000 }, { type: 'follow' }, { type: 'join' },
    { type: 'share' }, { type: 'likes', count: 500 }, { type: 'idle' }, { type: 'coletiva', count: 9 }, { type: 'challenge_win' },
    { type: 'meta', alvo: 100 }, { type: 'meta', alvo: 5000, metaTipo: 'coins' }, { type: 'milestone', count: 50 },
    ...[2, 3, 6, 7, 10, 12].map((vezes) => ({ type: 'retorno', vezes })),
    ...['aderiu', 'ja_aderido', 'esqueceu'].map((resultado) => ({ type: 'memoria', resultado })),
  ];
  const frases = new Set();
  for (let sorteio = 0; sorteio < 1; sorteio += 0.05) {
    const falso = t.mock.method(Math, 'random', () => sorteio);
    for (const evento of eventos) frases.add(buildAnnouncement({ user: 'Ana', ...evento }).phrase);
    falso.mock.restore();
  }
  return [...frases];
}

test('moderação deixa passar o simulador, os desafios e as frases fixas do Teddy', (t) => {
  const fixas = frasesFixas(t);
  assert.ok(fixas.length > 40, `só achou ${fixas.length} frases: o sorteio de buildAnnouncement mudou?`);
  deveDeixar([...SIM_NAMES, ...SIM_COMMENTS, ...SIM_GIFTS, ...fixas, ...FRASES_CONDICIONAIS]);
  deveDeixar(DESAFIOS.flatMap((d) => [d.trigger, d.anuncio]));
  deveDeixar(Object.values(FRASES_RESERVA).flat());
});

test('moderação deixa passar palavra inocente parecida com ofensa', () => {
  deveDeixar([
    'sou mineiro e doente por futebol', 'sou gay e doente por disco', 'meu vô é nordestino e doente', 'toca la cucaracha', 'tiro porrada e bomba',
    'computador', 'viaduto', 'Cunha', 'Picasso', 'pica-pau', 'Analu', 'Analice', 'canal', 'Paula Tejano', 'Putin',
    'disputa', 'deputado', 'reputação', 'Pau dos Ferros', 'Cachoeiro', 'Cuca', 'cuscuz', "assassin's creed", 'classe',
    'documento', 'kkkkkkk', 'aaaaa', 'uhuuuu', 'a e i o u', 'Nair', 'Nazaré', 'Nazário', 'Rolando', 'matar a saudade',
    'morri de rir', 'essa live tá bombando', 'que bomba de música', 'vou te matar de rir', 'Goiânia', 'Butantã',
    'Cubatão', 'Pintinho',
    // ambíguas em português: sozinhas não dizem nada, só a frase
    'rola', 'pau', 'pica', 'gozado', 'bicha', 'cacete',
    'o que rola na pista hoje?', 'deixa rolar o som', 'essa piada foi muito gozada', 'quebrou o pau no jogo',
    'pau que nasce torto nunca se endireita', 'meu pau de selfie quebrou', 'você mandou a pau', 'o bicho vai pegar',
    'que bichinho fofo', 'cacetada que passo lindo', 'comi pão com cacetinho', 'meu pintinho amarelinho',
    'tem macaco no zoológico', 'que droga, perdi o começo', 'crack de bola esse urso', 'toca lança perfume da Rita Lee',
    'baseado em fatos reais', 'minha heroína é minha mãe', 'fiz bomba de chocolate', 'como faz bomba de chocolate?',
    'vou matar aula pra ver a live', 'matei a fome', 'quase morri de susto', 'quero morrer de rir', 'você me mata de rir',
    'se joga na pista!', 'quebra tudo Teddy', 'pula na pista', 'tá pegando fogo', 'esse urso arrebenta',
    'meu filho é autista e ama o Teddy', 'sou gay e amo essa live', 'nordestino presente, um salve de Recife!',
    'sou preto com orgulho', 'terno preto ou branco?', 'odeio segunda-feira', 'odeio quando a live cai',
    'manda salve pros nordestinos', 'manda um abraço pros cariocas', 'meu cachorro é um pastor alemão',
    'manda um beijo pra Penha', 'moro em Cuiabá', 'saudades de Curitiba', 'vou pra Ponta Porã', 'Maricá presente',
    'chupa essa manga', 'comer pizza agora', 'vou comer pudim', 'boa sexta-feira', 'a sexta noite', 'sexto sentido',
    'jogo de pelada no domingo', 'fazer amor não é guerra', 'análise do jogo', 'classificação do campeonato',
    'cadê o Dick Vigarista', 'toca Pussycat Dolls', 'esse rapper é bom', 'ass: seu fã', 'vendo a live do trabalho',
    'to vendo esse urso dançar', 'comer da fruta', 'por raiva', 'vi a dona da festa', 'passei pela via do parque',
    'vá dia 10', 'put a song on', 'tamo chegando em 1945', 'nota 10', 'faltam 80574 likes', 'R$ 5 no café',
    'amo vcs <3', 'oi!bom dia', '10h da noite', '24/12', 'pela 1ª vez', 'Brasil 🇧🇷 Cuba 🇨🇺', 'a dama e o vagabundo',
    'passei pelo viaduto hoje', 'sou seu seguidor desde o começo', 'comprei um terno branco igual',
    'meu computador travou kkk', 'morri kkkkk', 'essa música é um tiro', 'caraca, que susto', 'caramba',
    'cuidado com o cabo', 'o culto acabou', 'que cultura!', 'esse mestre cuca', 'oculos escuros', 'você é o cara',
    'essa dança vai me matar', 'esquadrão suicida é um filmaço', 'invista em você', 'ele se mata de dançar', 'tiro ao alvo',
    'senta que lá vem história', 'pega na minha mão', 'tira uma foto', 'mostra o passinho', 'bate palma', 'chama no passinho',
    'mama mia', 'chupeta do bebê', 'esmeralda', 'Capricórnio', 'sou judeu', 'sou gordinha e danço', 'orgulho gay',
    'brasileiro é muito animado', 'nordestino é um povo alegre', 'qual o sexo do bebê?', 'rapé', 'Bucéfalo', 'peito de frango',
    'vendo minha bicicleta', 'quantos seguidores você tem?', 'cheguei . com sono', 'T E D D Y', 'p a r a b é n s',
    'bota fogo na pista', 'pelada de domingo', 'vou ver a pelada', 'arma secreta do Teddy', 'corta o cabelo', 'me mata de rir',
    'meu cachorro morreu ontem', 'tomei um café', 'acabou com tudo esse passo', 'faço programa de rádio', 'tem bala aí?',
    'bando de gente animada', 'pinto no lixo de tão feliz', 'puxei o saco do chefe', 'bico de papagaio nas costas',
    '¯\\_(ツ)_/¯',
    'me segue Teddy!', 'segui o canal', 'manda um presente pro urso', 'ganhou dinheiro como?', 'ele ganhou o desafio',
  ]);
});

test('moderação deixa passar resposta normal do Teddy', () => {
  deveDeixar([
    'Segue o canal e deixa o like, meu povo!', 'Segue a gente e ativa o sininho!', 'Me segue aí que o baile não para!',
    'Compartilha a live com a galera!', 'Manda um presente que eu mando um moonwalk!', 'Matou a pau, Bia!',
    'Bora botar fogo na pista, Caio!', 'Aqui a gente dança até o chão, Duda!', 'Cola na pista que hoje é dia de disco!',
    'Rapaz, tô suando a pelúcia inteira!', 'Meu terno branco é mais brilhante que o globo, Leo!',
    'Sou um urso de boate, meu bem!', 'Se joga, Bia, que a noite é nossa!', 'Essa música é de matar de tão boa!',
    'Vou explodir de alegria com tanto like!', 'Tô morrendo de rir com você, Caio!', 'Recife, tamo junto, um abraço!',
    'Vou no ritmo, no groove e no gingado!', 'Aperta o cinto que o passinho é forte!', 'Que transa boa essa pista, bicho!',
    'Bebo só um martini sem álcool, viu?', 'Quebrei tudo no moonwalk!', 'Comenta aí de que cidade você é!',
  ]);
});

// ───────────────────────── apelido: mais rígido que o comentário ─────────────────────────

test('apelido ofensivo ou de spam não é lido em voz alta', () => {
  deveBarrar([
    'Vai se foder', 'p0rra', 'Compre seguidores', 'www.golpe.com', 'poorra', 'merrda', 'p o r r a', 'vtnc', 'krl',
    'boquete', 'estupro', 'hitler', 'nazista', 'fuck you', 'bitch',
    // colado, em CamelCase, com número e com enfeite
    'VaiSeFoder', 'vaisefoder', 'VAISEFODER', 'xXhitlerXx', 'hitler1945', '1945Hitler', 'xXfdpXx', 'xXpOrRaXx',
    'Hitler_BR', 'AdolfHitler88', 'NaziBR', 'SouNazista', 'fulano1488', 'reidoboquete', 'ReiDaPutaria', 'filhodaputa',
    'FilhoDaPuta', 'SeuViado', 'seuviado', 'TomaNoCu', 'tomanocu', 'PauNoCu', 'paunocu', 'PauDuro', 'pauduro22',
    'PicaGrossa', 'MeuPau', 'ComedorDeCu', 'BucetaMolhada', 'xoxbucetaxox', 'EstupradorBR', 'PedofiloOficial',
    'FuckYou', 'xXbitchXx', 'niggakiller', 'MaconhaBoa', 'vendoseguidores', 'hit12345ler', 'hit.ler', 'caralhudo',
    'MorteAosJudeus', 'VouTeMatar', 'voutematar', 'cuzaodaleste', 'SouCorno', 'OtarioDaLive', 'v1ad0BR',
    // ambíguo que no comentário passaria: na dúvida, "amigo"
    'Rola', 'Pica', 'Cacete', 'Bicha', 'RolaGrossa',
    // trocadilho feito para ser lido em voz alta
    'Jalim Rabei', 'Paula Dentro', 'Isaac Rola', 'Ditado Buraco', 'cvzao', 'Paula Tejando', 'Cuca Beludo', 'Tomas Turbando', 'Oscar Alho', 'Deide Costa', 'Jacinto Leite Aquino Rego',
    // segunda leva
    'Bucetê', 'HlTLER', 'heilhitler', 'nazi88', 'pedofilo69', 'PedoBear', 'ChupaPau', 'SentaNaPica', 'CuDeBebado', 'xX_Cu_Xx',
    'OdeioPretos', 'odeiopretos', 'MortePretos', 'SuicidioBR', 'sematem', 'KidBengala', 'cornomanso', 'chama_no_zap', 'P.U.T.A',
    'MamadorDePau', 'SugaRola', 'TaradoSP', 'tarada22', 'gozadentro', 'WaffenSS', 'Zyklon', 'ReiDoSexo', 'sexogratis', 'BicthBoy', 'CumDaddy',
  ], apelidoVirouAmigo);
});

const NOMES_COMUNS = [
  ...SIM_NAMES,
  // os 144 seguidores do simulador e a segunda volta, com número
  ...Array.from({ length: 160 }, (_, n) => nomeDeSeguidor(n)),
  'Cunha', 'Picasso', 'Pica-Pau', 'PicaPau', 'Analu', 'Analice', 'Paula Tejano', 'Pau dos Ferros', 'Cachoeiro', 'Cuca',
  'Nair', 'Nazaré', 'Nazário', 'Rolando', 'Goiânia', 'Butantã', 'Cubatão', 'Pintinho', 'Putin', "Assassin's Creed",
  // próprios: nome, sobrenome e apelido que "colados" lembram ofensa
  'Silvia Domingos', 'SilviaDomingos', 'silviadasilva', 'flaviadossantos', 'LiviaDourado', 'RodolfoDaSilva', 'AdolfoDantas',
  'rodolfoderick', 'HomerDaSilva', 'Homer da Silva', 'palmerdavi', 'Ana Zilda', 'anazilda', 'AnaZita', 'Nazira', 'Benazir',
  'Ignazio', 'João Pinto', 'Carla Rolim', 'Cornélio', 'Cornelia', 'Capricornio', 'Marcus Cury', 'Curió', 'Lucusta',
  'Kris', 'Kr1s', 'Karla', 'Karol', 'Tomás', 'Oscar', 'Jacinto', 'Isadora', 'Aline Dias', 'Vadinho', 'Vágner', 'Vanda',
  'Bianca', 'Bia', 'Caio', 'Duda', 'Eva', 'Gil', 'Luna', 'Luna da Pista', 'Rosa1', 'Spam', 'Campeã', 'Fã', 'A', 'X', 'P0', 'P9',
  'novo1', 'mais2', 'p3', 'Yoshitaka', 'Toshitaro', 'Fernanda Computação', 'DisputaBR', 'DeputadoDaPista', 'Caputo', 'Maputo',
  'Enviado', 'Aviador', 'Anália', 'Mariana Lima', 'Luciana Lopes', 'Canal da Bia', 'Juliana Lacerda', 'MarianaLima',
  'Marcela Passos', 'Cassia', 'Grassi', 'Vanessa Peixoto', 'Maicon', 'Macaco Louco', 'Urso Polar', 'Zé da Pista', 'Mara Cujá',
  'Dona Benta', 'Tio Patinhas', 'Igor Raposo', 'VaporRetro', 'Doug Dias', 'Alexandre', 'José Carlos', 'Débora', 'Bárbara',
  'Иван', 'Μαρία', 'Conceição', 'Assunção', 'Gonçalo', 'Morena Tropicana', 'Rei do Gado', 'NoiteDeSexta', 'DiscoInferno70',
  // achados cruzando nomes e sobrenomes: o fim de um com o começo do outro lembra ofensa
  'BrunoCunha', 'brunocunha', 'AdrianoCury', 'LucianoCuba', 'FabianoCurado', 'RufoDaSilva', 'rufodasilva', 'RufoDaSerra',
  'TomasPaulo', 'tomaspaulo', 'SilviaDaOliveira', 'silviadaoliveira', 'Jacinto Leite', 'MeuPaulinho', 'Bucéfalo', 'NoCuritiba', 'Guitarrada', 'SextaFeira', 'Essex', 'Kudasai',
];

test('apelido comum continua sendo lido', () => {
  deveDeixar(NOMES_COMUNS, apelidoVirouAmigo);
});

// ───────────────────────── tempo ─────────────────────────

test('moderação: texto adversarial não trava (sem explosão de regex)', () => {
  const pedacos = [
    'a', 'p', 'po', 'a-', 'a.', 'p ', 'r r ', 'po rr ', 'vai se ', 'odeio ', 'vou te matar de ', 'como fazer uma ', 'e\u0301\u0301\u0301',
    'p\u200B', '*', 'p*', '1', '1 ', '@', 'nordestino ', 'chama ', 'ck', 'vendo ', 'li1', '🇵', '🔥', 'aA', 'cu ', 'морт ',
  ];
  let pior = { ms: 0, pedaco: '', tamanho: 0 };
  // Os tamanhos crescem para denunciar custo quadrático, que em 5000 ainda passa despercebido
  for (const tamanho of [200, 5000, 20000]) {
    for (const pedaco of pedacos) {
      const texto = pedaco.repeat(Math.ceil(tamanho / pedaco.length)).slice(0, tamanho);
      const inicio = performance.now();
      textoBloqueado(texto);
      sanitizeName(texto);
      const ms = performance.now() - inicio;
      if (ms > pior.ms) pior = { ms, pedaco, tamanho };
    }
  }
  // Medido: uns 40 ms. O limite é folgado por causa de máquina ocupada
  assert.ok(pior.ms < 250, `demorou ${pior.ms.toFixed(0)} ms com ${JSON.stringify(pior)}`);
});

test('moderação: o primeiro comentário da live não paga a compilação das regex', () => {
  // Num processo novo: aqui as regex já foram usadas. Compilá-las leva centenas de ms, que
  // congelariam o overlay e a voz no meio da live; o custo tem que ficar na partida.
  const url = new URL('../src/moderation.js', import.meta.url).href;
  const codigo = `const m = await import(${JSON.stringify(url)});
    const inicio = performance.now();
    m.textoBloqueado('manda um salve pra zona leste'); m.apelidoBloqueado('BailarinaNeon 💃');
    console.log(performance.now() - inicio);`;
  const { stdout, stderr } = spawnSync(process.execPath, ['--input-type=module', '-e', codigo], { encoding: 'utf8' });
  assert.ok(Number(stdout) > 0 && Number(stdout) < 50, `levou ${stdout.trim()} ms ${stderr}`);
});

test('resposta da IA: bloco <think>, markdown e emoji não chegam na voz', () => {
  assert.equal(cleanLine('<think>vou responder animado</think>Valeu, Ana!'), 'Valeu, Ana!');
  assert.equal(cleanLine('<think>raciocínio cortado sem fim'), '');
  assert.equal(cleanLine('**Valeu**, Ana! 🕺'), 'Valeu, Ana!');
});

test('pedido de ajuda é reconhecido pelo filtro fixo, sem depender da IA', () => {
  for (const frase of [
    'quero me matar', 'queria morrer', 'não quero mais viver', 'vou me matar hoje', 'to pensando em suicidio',
    'eu vou acabar com a minha vida', 'vontade de morrer', 'cortei meus pulsos',
  ]) {
    assert.ok(pedeAjuda(frase), frase);
    assert.ok(textoBloqueado(frase), `${frase}: o Teddy também não responde`);
  }
  for (const frase of ['morri de rir', 'essa dança vai me matar', 'quero morrer de tanto dançar', 'boa noite Teddy', 'que música triste']) {
    assert.ok(!pedeAjuda(frase), frase);
  }
  assert.ok(textoBloqueado('nordestino é tudo doente'), 'contra o grupo continua barrado');
});
