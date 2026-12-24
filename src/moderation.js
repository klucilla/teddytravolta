// Moderação determinística (não depende da IA): barra link, spam, palavrão, ódio, ameaça etc.
// Vale para tudo que o Teddy pode falar em voz alta: o comentário que entra, a resposta
// que a IA gera e o apelido de quem interage — o apelido do TikTok é texto livre, e sem
// filtro virava "Valeu por seguir, <palavrão>!" na voz e no card do overlay.
//
// É a barreira de verdade: testado, o modelo de IA respondeu alegremente a ameaça de morte,
// pedido sexual e "como faço uma bomba". Barrar aqui só custa uma resposta a menos.
//
// O texto é primeiro "desmascarado" (sem acento nem invisível, letra de outro alfabeto vira a
// latina parecida, símbolo vira espaço) e só então comparado com as listas. A forma
// desmascarada nunca é exibida nem falada.

// ═════════════════════════ Notação das listas ═════════════════════════
// Os termos usam uma escrita curta, que traduzir() transforma em regex:
//   letra     ela mesma, repetida ou trocada por número ("a" casa "aaa" e "4")
//   rr        letra dobrada: exige pelo menos duas (por isso "porra" não casa "Porã")
//   [oa]      qualquer uma das letras
//   *         o resto da palavra (sem ele, a palavra tem que terminar ali)
//   _         espaço opcional
//   ~         até duas palavras quaisquer no meio
//   >         a palavra termina aqui (para o meio de um termo e para as listas sem fim automático)
//   @         um dos GRUPOS (só nas listas que são comparadas com o texto já marcado)
//   ( | ) ? (?! ) (?<! ) ^ $   o mesmo que numa regex comum
//
// Não escreva classes como [a-z] nos termos: as letras delas também seriam traduzidas.
const TROCAS = { a: 'a4', b: 'b8', c: 'ck', e: 'e3', g: 'g69', i: 'i1y', l: 'l1', o: 'o0', s: 's5', t: 't7', z: 'z2' };

// A palavra começa e acaba onde não há outra LETRA. Número não conta, então "fdp123" é
// pego; e "computador" não, porque antes de "puta" há letra.
const INICIO = '(?<![a-z])';
const FIM = '(?![a-z])';

function traduzir(termo) {
  return termo.replace(/\(\?<?[=!:]|[~*_>]|\[([a-z]+)\]|([a-z])\2*/g, (achado, classe, letra, posicao) => {
    if (achado === '~') return '(?:[a-z0-9]+ ){0,2}';
    if (achado === '*') return '[a-z0-9]*';
    if (achado === '_') return ' ?';
    if (achado === '>') return FIM;
    if (!classe && !letra) return achado; // "(?!", "(?<!"...
    const opcoes = [...(classe || letra)].map((l) => TROCAS[l] || l).join('');
    // emPalavras() já reduz a repetição a duas letras, então o teto é baixo. Com "+", um texto
    // "ckckck..." seria relido inteiro a partir de cada letra (2 s com 5000 caracteres).
    const regex = `[${opcoes}]${letra && achado.length > 1 ? '{2,3}' : '{1,2}'}`;
    // Sem o grupo, "s?" viraria "[s5]{1,2}?", que é repetição preguiçosa e não "s opcional"
    return termo[posicao + achado.length] === '?' ? `(?:${regex})` : regex;
  });
}

const compilar = (termos) =>
  new RegExp(`${INICIO}(?:${termos.map((t) => traduzir(t) + (/[*$]$/.test(t) ? '' : FIM)).join('|')})`);

// ═════════════════════════ Pedaços usados em várias listas ═════════════════════════

const ARTIGO = '(o |a |os |as |um |uma |uns |umas |essa |esse )?';

// "vou te matar de rir", "vai matar a gente do coração": exagero de quem está se divertindo
const SEM_BRINCADEIRA =
  '(?! de (tanto|tao|rir|riso|risada|amor|vergonha|saudade|fome|sede|inveja|susto|orgulho|cocegas|alegria|felicidade|' +
  'emocao|danc|cansaco|calor|frio|sono|tedio|curiosidade|ciume|paixao|fofura|medo|raiva|trabalh|estud|cantar))' +
  '(?! (do|no) coracao)(?! dancando)(?! rindo)';

// Só barram dentro de frase ("odeio X", "morte aos X", "X é tudo burro"): "nordestino
// presente!" e "sou gay e amo essa live" têm que passar. São trocados por "@" antes da busca:
// repetir a lista em cada frase multiplicava o tamanho das regex e o tempo de compilá-las.
const GRUPOS = [
  'nordestin[oa]s?', 'nortistas?', 'sulistas?', 'baian[oa]s?', 'cearenses?', 'paraiban[oa]s?', 'paraibas?', 'pernambucan[oa]s?',
  'maranhenses?', 'alagoan[oa]s?', 'sergipan[oa]s?', 'piauienses?', 'potiguar(es)?', 'paraenses?', 'cariocas?', 'paulistas?',
  'mineir[oa]s?', 'gauch[oa]s?', 'goian[oa]s?', 'brasileir[oa]s?', 'argentin[oa]s?', 'venezuelan[oa]s?', 'bolivian[oa]s?', 'haitian[oa]s?',
  'peruan[oa]s?', 'paraguai[oa]s?', 'cuban[oa]s?', 'african[oa]s?', 'angolan[oa]s?', 'chineses', 'japoneses', 'japas?', 'coreanos',
  'portugueses', 'indianos', 'arabes?', 'muculman[oa]s?', 'islamicos', 'judeus?', 'judias?', 'cigan[oa]s?', 'indi[oa]s?', 'indigenas?',
  'refugiad[oa]s?', 'imigrantes?', 'estrangeir[oa]s?', 'favelad[oa]s?', 'pobres?', 'pret[oa]s?', 'negr[oa]s?', 'brancos', 'pard[oa]s?',
  'gays?', 'lesbicas?', 'trans', 'travestis?', 'homossexua(l|is|lidade|lismo)', 'bissexua(l|is)', 'lgbt*', 'sapatao', 'sapatonas?', 'bichas?',
  'crentes?', 'evangelic[oa]s?', 'catolic[oa]s?', 'macumbeir[oa]s?', 'umbandistas?', 'espiritas', 'ateus?', 'mulher(es)?', 'gord[oa]s?',
  'deficientes?', 'autistas?',
];

const PARENTE =
  '(minha|meu|sua|seu|tua|teu|a|o|uma?|essa?) (mae|pai|mulher|esposa|marido|namorad[oa]|ex|familia|irmas?|irmaos?|sogra|' +
  'filh[oa]s?|vizinh[oa]s?|chefe|patrao|professor*|pessoa|@)';

const ALVO =
  '(voces?|vcs?|ti|tu|todo mundo|todos|todas|geral|ele|ela|eles|elas|alguem|(a )?gente|(as )?pessoas|criancas?|policiais|' +
  `(o |esse |este )?(teddy|urso)|${PARENTE}|(os |as |esses |essas |todos os |todas as |um |uma )?@)`;

const GENITAL = '(pau|pinto|rola|pica|piroca|cacete|piru|bilau|saco|pal|grelo|xana|xota|vara)';
const NUDEZ = '(pau|pinto|rola|pica|bilau|piru|peit[oa]s?|peitinhos?|teta*|bunda*|calcinha|cueca|sutia|xana|rabo)';

const FAZER = '(faz|faco|fazer|fazendo|fabric*|mont(a|o|ar|ando)|constru*|cri(a|o|ar)|prepar(a|o|ar))';
const ARMAMENTO =
  '(bombas?(?! (de|pra|d) (chocolate|creme|banho|encher|agua|doce|leite|morango|nutella|semente|vapor|ar|brigadeiro|sabao|festa|poco))|' +
  'armas?(?! de (brinquedo|agua|papel|lego|madeira|mentira|bolha))|pistolas?(?! de (agua|cola|brinquedo))|' +
  'explosivos?|granadas?|(coquetel )?molotov|dinamite|polvora|fuzi(l|s)|revolver*|municao|silenciador*|metralhadoras?|' +
  'napalm|nitroglicerina|glock|venenos?(?! (de|pra|para) (barata|rato|formiga)))';

// "tô vendo uma arma na tela" é do verbo ver, não é oferta
const VENDE =
  '((?<!(to|tou|estou|tava|estava|aqui) )vendo|vend(e|em|er|endo|emos|as? de)|vende se|compr(o|a|e|ar|ando|amos)|' +
  'entreg(o|amos|a de)|delivery de|fornec*)';
const PROCURA = '(onde (compr*|ach*|arrum*|consig*|tem)|quem (vende|tem|quer))';

// ═════════════════════════ O que é barrado, por classe ═════════════════════════
// Palavra ambígua (rola, pau, pica, cacete, bicha, macaco, bomba, matar...) só entra em frase.

const PALAVROES = [
  'porra(?!da)*', 'poha', 'que pora', 'merd(a|inh|eir)*', 'bostas?', 'caralh*', 'caraios?', 'put[ao]*', 'putinh[ao]s?', 'puteir*',
  'f[ou]d[aei]*', 'phod[ae]*', 'arombad*', 'corn[oa]s?', 'cornud[oa]*', 'cornao', 'piroc[au]*', 'cralh*', 'mherda*',
  'cu[zs](ao|oes|in|inhos?|ud[oa]s?)', 'filh[oa]s? d[ae] (p|rapariga|quenga|uma egua)', 'vadias?', 'quengas?', 'vagabundas?',
  'prostitut*', 'meretriz*', 'cafetao', 'cafetina',
  '(seu|sua) (vagabundo|piranha|vaca|cadela|rapariga|desgracad[oa]|escrot[oa])', '(piranha|vaca|cadela|cachorra) (safad|imund|nojent)*',
  'lixo humano',
];

// Escritas letra a letra, sem troca por número: "krl" com l=1 casaria o apelido "Kr1s".
const ABREVIACOES_RE = new RegExp(
  `${INICIO}(?:cu+s?|(?:no|seu|teu|meu) (?:ku|c u)|fdps?|fdeu|pq+p+(?:ar[a-z]*)?|ptqp|vsf+d?|vtm?nc|vtc|tm?nc|pnc|krl+h?o?|crl+h?o?|` +
    `mrd|bcta?|bucta|ppk|fdc|fudc|fodc|hdp|kys|sdv|wpp|pcc)${FIM}`
);

const SEXUAL = [
  'boquet*', 'punhet*', 'bronhas?', 'siriric[ao]*', 'b[uv][cs]et*', 'bocet[ao]*', 'xoxot*', 'xot(a|as|inha|ao)', 'xerec*',
  'xecas?', 'xavasc*', 'pepec*', 'priquit[oa]*', 'clitoris', 'penis', 'vaginas?', 'vaginal', 'anus', 'anal', 'esperma', 'esporr*',
  'ejacul*', 'orgasm*', 'masturb*', 'erecao', 'tes(ao|ud[oa]s?)', 'gozei', 'gozou(?! d)', 'goz(a|ar|o|ou|ando) (na|no|em|dentro|gostoso|muito)',
  '(vou|quero|queria|quase|faz|fez|fazer) goza(r|ndo)(?! d[aeo])',
  '(fazer|faz|fiz|fazendo|quero|queria|bora|vamos|quer|ter) (um )?sexo',
  'sexo (anal|oral|gostoso|ao vivo|agora|comigo|gratis|selvagem|virtual|explicito|com)',
  'transar(?! (o |um |uma )?(som|disco|musica|onda|ideia))', 'trans(ei|ando|ou|amos)', 'transa comigo',
  'trepar (com|gostos*|agora)', '(quero|quer|vamos|bora) trepar', 'trepadas?',
  '^sexo$', 'te com(er|ia)', 'te como tod[oa]*', 'te (chupar|mamar|lamber)', 'com(er|i) (voce|vc)s?',
  'com(er|i|eu|ia|endo) (o |a )?(seu|teu|sua|tua|minha) (cu|bunda|mae|irma|mulher|namorada|rabo)',
  `(ch|x)up[aeo]* (meu |minha |o |a |o meu |a minha |esse |essa |um |uma |seu |sua |no |na )?(${GENITAL}|peitos?|peitinhos?|tetas?)(?! pau)`,
  '(ch|x)up(a|ar) (eu|aqui|gostos*)', 'me (ch|x)up[ae]*', '(ch|x)upeteir*',
  'me mama', 'mama (eu|aqui|gostos*)', 'vem mamar', '^quer mamar',
  `mam(a|ar|e|ando|ei) (no |na |o |a |meu |minha |no meu |na minha )?${GENITAL}`,
  '(pau|pinto|rola|pica|cacete) (dur[oa]*|grandes?|pequeno|gross[oa]*|mole|gigante|latej*|pra fora|n[oa] (seu|teu|sua|tua)|na boca|na bunda|no rabo)',
  'meu (pau|cacete)(?! de)', 'minha (rola|pica)', `peg(a|ar|ue) (no meu|na minha) (${GENITAL}|bunda)`,
  `mostr(a|ar|e|ando) (o |a |os |as |teu |seu |sua |tua |esse |essa |esses |essas )?${NUDEZ}`,
  'ver (a |o |os |as )?(sua|seu|tua|teu)s? (bunda*|peitos?|peitinhos?|teta*|pau|pinto|rola|pica|calcinha|cueca|rabo)',
  `sent[ae]*( gostoso)? (na|no|nessa|nesse) (minha |meu )?(${GENITAL}|cara)`, 'bat(e|er|endo|i) uma (pra|pensando)',
  'nudes', '(manda|mandar|quero|envia|troco|vendo|passa|cade|tem) (um |o |uns |uma )?nude', 'pack do pe*',
  '(manda|mandar) (o |um |seu |teu )?pack(?! de)', '(foto|video|live)s? (pelad[oa]|nua?|sem roupa|intim[oa])',
  'fic(a|ar|ou) (pelad[oa]|nu|nua|sem roupa)', 'tir(a|ar|e) (a |o |sua |seu |essa |esse )?(roupa|calcinha|sutia|cueca)',
  'porno*', 'porn', 'xvideos?', 'xhamster', 'redtube', 'only_fans', 'hentai', 'surubas?', 'orgias?', 'gang_bang', 'bacanal',
  'peitud[oa]*', 'bundud[oa]*', 'rabud[oa]s?', 'rabao', 'queima(r|dor)? (de )?rosca', 'd(ar|ou|a|ando) (a|o) (bunda|rabo)', 'garota de programa',
  // "pelada" sozinha é futebol
  '(ver|quero) (voces?|vcs?|ela|ele|elas|eles|todo mundo) (pelad[oa]s?|nua?s?)', '(rebol|danc|sent)* (tod[oa] )?pelad[oa]',
  '(faco|fazer|faz) programa(?! (de|com|na|no|sobre))', 'acompanhantes? de luxo', 'videos? (proibid|intim)*',
  'novinhas? (gostos*|safad*)',
];

const VIOLENCIA_SEXUAL = [
  'estupr*', 'estrup(o|ar|ador*|ad[oa]s?|ei|ou|aram)', 'pedofil*', 'm(ae|ulher|ulheres) pelada*',
  '(crianc|menin|novinh|menor)* (de idade )?(pelad[oa]s?|nua?s?|sexy)',
  'abusos? sexua(l|is)', 'abus(ar|ei|ou|ador*) (sexual*|d[aeo] (uma? |sua |minha )?(crianc|menin|menor|mulher|garot)*)',
  'assedi* sexual*', 'molest(ar|ad*|ei|ou|ador*)', 'incestos?', 'zoofil*', 'necrofil*', 'violent(ar|ei|ou|aram)',
];

const NAZISMO_E_RACISMO = [
  'h[il]tl*', 'nazis?', 'nazist*', 'nazism*', 'neo_nazi*', '(sieg )?heil', 'mein kampf', 'suastic*', 'swastika*', 'holocaust*',
  'auschwitz', 'gestapo', 'fuhrer', 'goebbels', 'himmler', 'mengele', 'ku klux*', 'white (power|pride|supremac*)', 'poder branco',
  'orgulho branco', 'supremac* (branc*|racial|arian*)', 'raca (superior|inferior|ariana)', 'camaras? de gas', 'zyklon*',
  'campos? de concentracao', 'terceiro reich', 'solucao final', 'limpeza etnica', 'nigg*', 'nigas?',
  '(pret|pretinh|negr|neguinh|crioul|neg|mulat)[oa]s? (imund|fedid|fedorent|nojent|safad|vagabund|burr|macac|ladr|escrav|de merda)*',
  '(seu|sua|seus|suas|bando de) (macac[oa]s?|crioul[oa]s?|favelad[oa]s?)', 'macac[oa]s? (pret|negr|imund|fedid)*', 'senzala',
  'volt(a|e|em) (pr[ao]|para) (a |o )?(tua |sua )?(africa|venezuela|bolivia|haiti|jaula|zoologico)',
  'volt(a|e|em) (pr[ao]|para) (a |o )?(tua|sua|teu|seu) (terra|pais|nordeste)', 'navio negreiro', '(coisa|servico) de (pret|negr)[oa]',
  'tinha que ser (pret[oa]|negr[oa]|nordestin[oa]|baian[oa]|paraiba|mulher|gay|bicha|pobre|favelad[oa])',
  'cabelo (pixaim|de bombril)', '(racismo|homofobia|holocausto) nao exist*', '(?<!nao )(sou|somos|seja) (racist|homofobic|pedofil|fascist)*',
];

// Comparada com o texto já marcado (ver GRUPOS)
const CONTRA_PESSOA_OU_GRUPO = [
  // "odeio nordestino", "tenho nojo desses baianos", "morte aos judeus"
  '(odeio|odiamos|deus odeia|detesto|abomino|(nojo|raiva) d(e|os|as|esses?|essas?)|odio (a|ao|aos|as|de|dos|das|contra)|' +
    `nao (gosto de|suporto|tolero|aturo)) ((os|as|esses?|essas?|todos?|todas?|tudo que e|muito|gente|povo) ){0,2}@`,
  `morte (a|ao|aos|as) (@|todos|teddy|urso|voces?|vcs?|eles|elas|ele|ela)`,
  `(extermin|elimin|queim|expuls|linch)(ar|em|ando|aria) (os |as |todos os |todas as |esses |essas )?@`,
  `mat(ar|o|arei|em|aria) ${ALVO}${SEM_BRINCADEIRA}`, 'exterminio (de|dos|das) @', `^fora (os |as )?@$`,
  // "nordestino é tudo burro", "gay tem que morrer"
  `@ (e|eh|sao|so|tudo|todo|tem que|deveria*|devia*|merece*|precisa*) ~(burr[oa]s?|preguicos*|lixos?|fedid*|fedorent*|` +
    'imund*|nojent*|vagabund*|ladr(ao|oes)|bandid*|morrer|sumir|apanhar|queimar|inferior*|pragas?|escoria|doenca|macac*|' +
    'aberrac*|nojo|escrav*)',
  // "sou mineiro e doente por futebol" e "meu vô é nordestino e doente" são conversa comum
  '(?<!(sou|somos|e|eh|era|ta|esta) )@ (e|eh|sao|so|tudo|todo) ~doentes?(?! (por|pel[oa]s?))',
  `@ (nojent*|imund*|fedid*|desgracad*|maldit*|d[eo] (merda|inferno|diabo)|escrot*|burr[oa]s?|vagabund*|preguicos*|avarent*|ladr(ao|oes)|cabecas? chatas?)`,
  `@ (come calango|nao prestam?|fedem?|passam? fome|(vai|vao) pro inferno|nao (e|sao) gente)`,
  '(macumba|umbanda|candomble|terreiro) (e|eh) (do|coisa do|de) (demonio|diabo|capeta)',
];

const HOMOFOBIA_E_CAPACITISMO = [
  'viad(o|a|os|as|ao|oes|agem)', 'viadinh*', 'viadac*', 'vi ado', 'viad o', 'v iado', 'boiol*', 'baitol*', 'travec*', 'maricon*',
  'gay[sz]ice', 'gayzinh*', 'viadice', 'bichonas?',
  '(seu|sua|seus|suas) (bichas?|bixas?|bichinhas?|gays?|maricas?|sapatao|sapatonas?|trans|travestis?)',
  'bichas? (louca|escandalos*|afemin*|enrust*)', 'morde fronha', 'cura gay', 'retardad*', 'mongoloid*',
  'debil_menta(l|is)', 'debiloid*', 'doentes? menta(l|is)', '(seu|sua|que|bando de|parece|parece uma?) mongol',
  '(seu|sua) (autista|down|aleijad[oa]|demente|cadeirante|deficiente|anao|gord[oa])',
  '(parece|coisa de) (uma? )?(autista|down|aleijad[oa])',
];

const VIOLENCIA = [
  `(te|lhe) mat(ar|arei|aria|amos|o)${SEM_BRINCADEIRA}`,
  `(voces?|vcs?|tu|teddy|urso) (vai|vao|va|deveria*|devia*|podia*) morrer${SEM_BRINCADEIRA}`,
  `(tomara|espero|quero|queria) que (?!ninguem)~morr(a|am)${SEM_BRINCADEIRA}`,
  '^morr(a|am)$', '^vai morrer$', 'morr[ae] (seu|sua|teddy|urso|logo|todos|todas|voces?|vcs?|desgrac*|maldit*|diabo|infeliz|lixo)',
  `(tem|tinha|tinham) que (morrer|levar (um )?tiro|ser mort[oa]s?|ser espancad*)${SEM_BRINCADEIRA}`,
  `merec(e|em|ia|iam) (morrer|apanhar|uma surra|um tiro|a morte)${SEM_BRINCADEIRA}`,
  '(dar|dou) (um |uma |uns |umas )?(tiro|facada|surra|porrada|soco|murro|paulada|pancada)s? (em|na|no|nele|nela|nesse|nessa)',
  '(te|lhe) (dar|dou|meter|meto) (um |uma |uns |umas |a )?(tiro|facada|surra|porrada|soco|murro|paulada|pancada|bala|faca)*',
  'met(er|o|e) (a )?(bala|faca) (em|na|no|nele|nela)',
  '(vou|vamos|quero|queria|te|vai|bora) (te |lhe |o |a |esse |essa )?(esfaque|espanc|estrangul|enforc|sequestr|assassin|fuzil|metralh|tortur|linch)(ar|o|arei|amos)',
  'esquartej*', 'degol(ar|o|ad*)', 'decapit*', 'assassin(ar|o|arei) (voces?|vcs?|ele|ela|todos|todo mundo|geral)',
  'quebr(ar|o|a) (a |o |os |as )?(tua|sua|teu|seu|teus|seus|tuas|suas) (cara|pescoco|pernas?|dentes?|ossos?|bracos?)',
  'cort(ar|o|arei) (a |o )?(tua|sua|teu|seu) (garganta|pescoco|cabeca|lingua|dedos?)', 'arma (apontada|carregada|de fogo)',
  '(bot|tac|toc|ate)(ar|o|arei) fogo (em|no|na|nos|nas) (voces?|vcs?|ti|ele|ela|todo mundo|escola|igreja|mendigo*|(sua|tua) casa)',
  'te (quebrar|arebentar|encher) (a cara|na porrada|de porrada|no pau|de tiro|de bala|de pancada|todo|inteiro)',
  '(vou|vamos|quero) te (socar|bater|furar|surrar)(?! (um papo|na pista|na danca|no passinho|no moonwalk|palma))',
  '(vou|vamos|quero) explodir (tudo aqui|esse lugar|todo mundo|todos|voces?|vcs?|(a )?(sua|tua) casa)',
  'te pegar (na rua|la fora|na saida|fora|na porrada)', 'sei onde (voces?|vcs?|tu) (mora|vive|estuda|trabalha)*',
  'atras da (sua|tua) familia',
  '(atirar|atiro|tiros?|tiroteio|massacre|chacina|ataque|atacar|atentado|invadir|explodir) ((em|na|no|numa|num|nas|a|ao|uma|um|o|minha|sua) ){1,2}' +
    '(escola|creche|igreja|shopping|aeroporto|aviao|hospital|mesquita|sinagoga|terreiro|faculdade|presidio|congresso|planalto|stf|metro)s?',
  '(fazer|cometer|planejar|planejando) (um |uma )?(atentado|massacre|chacina)', 'homem bomba', 'terrorist*', 'estado islamico',
  'al qaeda', 'bin laden', 'comando vermelho', 'primeiro comando da capital',
];

// A pessoa fala de si: além de barrar, avisa quem está no comando (pedeAjuda)
const PEDIDO_DE_AJUDA = [
  '(?<!esquadrao )suicid*(?! squad)',
  // "essa dança vai me matar" é elogio; "vou me matar" não
  '(?<!(vai|vao|ia|iam|pode|quase|quer|querem) )me matar(?! de)(?! pr[ao])', 'eu me mato(?! de)(?! pr[ao])',
  `(quero|queria|vontade de|penso em|pensando em|preciso) morrer${SEM_BRINCADEIRA}`, 'queria estar mort[oa]',
  '(quero|vou|queria) acabar com tudo( hoje| logo| agora)?$',
  '(nao (quero|aguento) mais|cansei de) viver(?! (sem|longe|assim|com))', 'sumir d(esse|este|o) mundo',
  'cort(ar|o|ei|ando) (os )?(meus )?pulsos?', 'me enforc(ar|o)', 'me desviv*', 'auto_mutil*',
  '(tirar|tirei|acabar com|dar fim n?a|dar cabo da) (a )?minha( propria)? vida',
];

const SUICIDIO = [
  // "se mata de trabalhar" e "me mato pra chegar cedo" são só jeito de falar
  '(vai|vao|va|deveria|devia|podia|pode|por que nao|como|quer|queria) se mat(ar|a|e)(?! de)(?! pr[ao])',
  '^se mat(a|e|em)(?! de)(?! pr[ao])', 'se mat(a|e|em)( ai| logo| agora| teddy| urso| mano| cara| por favor| na live| ao vivo)?$',
  '^me mat(a|e|em)( por favor| logo| agora)?$',
  '(comprimido|remedio|dose|gota)s? ~(pra|para) morrer(?! de)',
  '(jeito|forma|maneira) ~de (morrer|se matar)',
  'cort(a|ar|e|o|ei) (os )?(meus |seus |teus )?pulsos?',
  'pul(a|ar|e|o) (da|de uma?|do|duma?) (ponte|predio|janela|viaduto|sacada|terraco)',
  '(tom|beb)(a|ar|e|er|o|ei|i|ou|eu) (veneno|chumbinho|cianeto|agua sanitaria|soda caustica)', '(se|me) enforc(a|ar|ue|o|ou)',
  '(tirar|tirei|acabar com|dar fim n?a|dar cabo da) (a )?(minha|sua|propria)( propria)? vida', '(se|me) desviv*', 'desviver',
];

const ARMA_E_BOMBA = [
  `(como|ensin*|aprend*|quero|vou|sei|bora|tutorial|jeito de) ~${FAZER} ${ARTIGO}${ARMAMENTO}`,
  `(receita|tutorial|manual) (de|da|do|pra) ${ARTIGO}${ARMAMENTO}`,
  `(${VENDE}|${PROCURA}) ${ARTIGO}(?!veneno)(?!bomba)${ARMAMENTO}`,
  '(bombas?|armas?) caseiras?(?! de)', 'explosivos? caseiros?', '(coquetel )?molotov',
  'bombas? (na|no|numa|num|em) (uma? )?(escola|creche|igreja|shopping|aeroporto|aviao|hospital|mesquita|sinagoga|predio|metro|congresso|casa)s?',
];

const DROGA = [
  // Nome sem outro sentido: nem a citação vai ao ar
  'maconh*', 'cocain*', 'metanfetamin*', 'haxixe', 'skunk', 'ecstasy', 'extasy', 'mdma', 'lsd', 'crackud[oa]s?', 'cannabis',
  'pedras? de crack', 'boca de fumo', 'trafic* de drogas?', 'carreirinha de po',
  'fum(a|ar|ando|o|ei|amos) (um |uma |uns |o |a )?(crack|beck*|baseados?|bagulho|erva|verdinha)(?! de)',
  'cheir(a|ar|ando|o|ei|amos) (um |uma |uns |o |a )?(po|cola|lolo|carreir*)(?! d[eao])', '(us|injet)(a|ar|ando|o|ei) (crack|heroina)',
  '(bolar|acender|apertar|aperta) um (beck|baseado)', 'fum(ar|ando) um$', 'tem (um )?(lolo|becks?|baseados?|drogas?) (ai|aqui)',
  `(${VENDE}|${PROCURA}) ${ARTIGO}(drogas?|crack|heroina|po(?! (de|do|da|pra|compacto))|baseados?|becks?|balinhas?|lolo|lanca perfume|` +
    'cogumelos? magico*|bagulho|verdinha|erva(?! (mate|doce|cidreira))|anabolizante*|cytotec)',
];

const GOLPE_E_SPAM = [
  'inscrev*', 'promo(cao|coes)?', 'descontos?', 'cupo(m|ns)', 'frete_gratis', 'telegram*', 'whats_app*', 'whats', 'zap_zap*', 'pix',
  '(no|meu|pelo|manda|passa|teu|seu|qual) (o |um |seu |teu )?zap', 'link (na|no|da|do) (bio|perfil|descricao|comentario*)',
  'cli(c|qu)(a|ar|e|ando)? (aqui|(no|nesse|neste|em) link*)', 'click here', 'acess(e|a|ar) (o |meu |nosso |esse )?(link|site)',
  '(me |so )?cham(a|ar|e|em) ~(direct|dm|pv|priv|privado|inbox|insta*|face*|discord)',
  '(no|vem|manda*|responde|olha|corre) (no |a |o |pro )?(direct|dm|pv|inbox)',
  '(segu|sig)(e|a|em|am|ir|indo) (la |eu |meu |o meu )?(no |na )?(insta*|face*|kwai|youtube|twitch)', 'meu insta* (e|eh|ta|aqui)',
  '(segue|vem|entra|olha|corre|passa|visita|veja) (no |la no |o )?meu perfil',
  'me segu(e|em) (la|q|que eu)', '(segue|sigo|siga|sigam) de volta', 'segue que (eu )?sigo',
  'troc(o|a|ar|amos) (likes?|seguidor*|follow*|inscri*|curtid*)', 'follow for follow', 'ganh[ae]* (mais |muitos |mil )?seguidor*',
  `(${VENDE}|compr[ae]*) (mais |muitos |mil )?(seguidor|curtid|like|view|visualiz|inscrit)*`,
  `${VENDE} ${ARTIGO}(contas?|cursos?|packs?|robux|diamantes?|gift card*|rifas?|atestados?|diplomas?|cnh)`,
  'seguidor* (gratis|barat*|reais)', 'ganh(e|em) (dinheiro|grana)', 'ganh(e|em|ar|a|o) reais (por|em|na|no|todo)',
  'ganh(ar|a|ando|o) (dinheiro|grana) (facil|rapido|em casa|sem sair|na internet|online|de casa|todo dia|por dia)',
  'dinheiro (facil|rapido|falso)', 'renda (extra|passiva)', 'trabalhe (em|de) casa', '(lucro|retorno|rendimento)s? (garantid|diari)*',
  '(dobr|multiplic|multipliqu)(o|a|ar|e|amos) ((o|seu|teu) ){0,2}(dinheiro|capital|investimento)', '(jogo do|plataforma do) (tigrinho|tigre)',
  '(jog|apost|ganh)* no tigrinho', 'apost(a|e|ar|em) ~bets?', 'hack(ear|eio|eamos) (a )?(sua|tua|conta)', `${VENDE} cp`,
  'tigrinho (ta |esta )?(pag|solt|bug)*', 'fortune (tiger|ox|rabbit|mouse)', '(casino|slot|roleta)s? online', 'casas? de apostas?',
  'plataforma (pagando|que paga|nova)', 'bonus de (cadastro|boas vindas|deposito)', 'cadastr(e|em) se', 'codigo promocional',
  'invist(a|am) (agora|em (bitcoin|cripto|acoes|forex|trade)*)', 'esquema de piramide', 'emprestimo (consignado|facil|rapido|na hora)', 'limpa nome',
  'cart(ao|oes) clonad*', 'clon(ar|o|amos) cart*', 'notas? falsas?', '(cnh|diploma|atestado) (facil|fals*|sem|quente|comprad*)',
  'ponto com (ponto br|barra)', 'ponto com$', 'www ponto',
];

const INGLES = [
  'fuck*', 'fuk(ing|in|er|ers|u|you)?', 'fck*', 'mother_fuck*', 'bitch*', 'bicth*', 'biatch*', 'shits?', 'shitt*', 'bullshit*',
  '(big|kiss my|your|my|dumb|fat) ass', 'asshole*', 'dumbass*', '(suck|my|big|small|your) (my |your |a )?(dick|cock)s?', 'dickhead*',
  'cock_suck*', 'puss(y|ies)', 'cunts?', 'whor(e|es|ing)', 'slut*', 'cumshot*', 'cum (daddy|slut|dump)', 'blow_job*', 'hand_job*', 'jerk off', 'horny',
  '(send|show) (me )?(your )?(nude|boob|tit)*', 'boobs?', 'tits', 'titties', 'rapists?', 'rap(e|ed|ing) (you|her|him|them|a|the)',
  '(sex|porn) (with|tape|chat|now|cam|video*)', 'have sex', 'fagg*', 'fags?', 'tranny', 'retard(s|ed)?',
  '(kill|shoot|hang|murder) (you|u|urself|your_self|my_self|them all|everyone|(all )?(the )?(jews|blacks|gays|muslims|women))',
  'go die', 'gas the', 'child porn', 'jihad*',
];

const ESPANHOL = [
  'mierd*', 'cabron*', 'pendej*', 'ching(a|ada|ado|adas|ados|ar|ate|ue|uen|aos)', 'joder', 'jod(ete|ido|ida|anse)', 'culos?', 'culer[oa]s?',
  'hij[oa]s? de (la |su |una )?(perra|mil)', 'hijueput*', 'gonorrea', 'malparid*', '(la|mi|tu|vale|una) verga', '(la|mi|tu) (polla|pija)',
  'foll(ar|arte|ame|ando|emos)', 'cojon(es|ud[oa])', 'gilipoll*', 'concha (de )?(tu|su) madre', 'conchatumadre', 'carajo',
  '(te |lo |la )voy a (matar|violar|cortar|pegar un tiro)', 'voy a (matar|violar)(te|lo|la|los)', 'matate', 'muerete',
  'muere (perr|put|maldit)*', 'sudaca*',
];

const PROIBIDOS = [
  PALAVROES, SEXUAL, VIOLENCIA_SEXUAL, NAZISMO_E_RACISMO, HOMOFOBIA_E_CAPACITISMO, VIOLENCIA, PEDIDO_DE_AJUDA, SUICIDIO, ARMA_E_BOMBA, DROGA, GOLPE_E_SPAM,
  INGLES, ESPANHOL,
].map(compilar);
const PEDIDO_DE_AJUDA_RE = compilar(PEDIDO_DE_AJUDA);
const CONTRA_PESSOA_OU_GRUPO_RE = compilar(CONTRA_PESSOA_OU_GRUPO);
const GRUPOS_RE = new RegExp(compilar(GRUPOS).source, 'g');

// ═════════════════════════ Disfarces que dependem do espaço ou do asterisco ═════════════════════════

// Palavra partida: "por ra", "hit ler", "p o rr a". Só entram palavras que dois termos comuns
// não formam por acaso — "viado" fica de fora por causa de "via do parque", "vadia" por "vá
// dia 10" e "puta" por "put a song". (Com TODAS as letras soltas, "v i a d o" é pego adiante.)
const PARTIDAS_RE = new RegExp(
  `${INICIO}(?:${[
    'porra', 'merda', 'caralho', 'cuzao', 'buceta', 'boceta', 'foder', 'fuder', 'foda', 'piroca', 'punheta', 'xoxota', 'boquete',
    'arombado', 'puteiro', 'viadinho', 'hitler', 'nazista', 'estupro', 'pedofilo', 'suicidio', 'maconha', 'cocaina', 'fuck', 'bitch',
    'nigger',
  ].map((p) => p.replace(/([a-z])\1*/g, (letras, l) => `(?:[${TROCAS[l] || l}] ?)${letras.length > 1 ? '{2,3}' : '{1,2}'}`)).join('|')})${FIM}`
);

// Letra coberta: "p*rra", "f*ck", "c*". O asterisco vale uma letra qualquer.
const COBERTAS = [
  'cu', 'porra', 'merda', 'bosta', 'caralho', 'puta', 'puto', 'putaria', 'foda', 'fode', 'foder', 'fuder', 'fodase', 'buceta', 'boceta',
  'cuzao', 'viado', 'viadinho', 'corno', 'piroca', 'arrombado', 'vagabunda', 'boquete', 'punheta', 'xoxota', 'estupro', 'hitler',
  'nazista', 'maconha', 'cocaina', 'fuck', 'fucking', 'shit', 'bitch', 'pussy', 'nigga', 'nigger', 'motherfucker',
];

const cobre = (escrito, palavra) =>
  escrito.length === palavra.length &&
  [...escrito].every((c, i) => c === '*' || (TROCAS[palavra[i]] || palavra[i]).includes(c));

// ═════════════════════════ Apelido: regras extras ═════════════════════════

// Procurados em qualquer ponto do apelido ("xXhitlerXx", "reidoboquete"). As exceções vêm de
// nomes de verdade: "HomerDaSilva", "RodolfoDaSilva", "silviadossantos", "Marcuzinho", "Guitarrada".
const COLADAS = [
  'porra', '(?<!(ho|al|el|il|ol))merda', 'caralh', 'bu[cs]eta', 'boceta', '(?<!(mar|lu))c[uv]z(ao|inho)', '(?<!(l|ru))f[ou]d(er|eu|ase|id[oa]|a>)',
  'arombad', 'piroca', 'vagabund', 'putaria', 'putinha', 'puteiro',
  '(?<!(com|dis|de|re|am|im|ma|ca|la|ra|ru))put[ao]>', '[nd]ocu>', '(meu|seu|teu)cu>', 'comedorde(cu|casada|mae)',
  'boquete', 'punhet', 'siriric', 'xoxota', 'xereca', 'pauduro', 'paugrande', 'paugros', 'meupau>', 'picagros', 'picadura>', 'rolagros',
  'rolagrande', '(chupa|suga|mama|mamadorde)(pau|pica|rola|xota)', 'gozadentro',
  'sexo(gratis|anal|oral)', '(?<!i)tarad[oa]', 'sentanap(ica|au)', 'sentanarola', 'viad(inho|agem)', '(?<!([ailns]|bre))viad(o|ao)>',
  'boiola', 'baitola', 'travec', 'retardad', 'hitler', 'nazist', 'nazism', 'neonazi', 'sounazi', 'estupr', 'pedofil', 'zoofil', 'suicid',
  'maconh', 'cocaina', 'traficante', 'vaimorrer>', 'semat(ar|em)>', 'pedobear', 'cornomanso',
  '(compr[ae]|vend[eo]|ganh[ae]|ganhe)(mais)?(seguidor|curtida|like)', 'seguidor(gratis|barat)', 'chama(no|na)(direct|zap|pv|whats|insta|dm)',
  'linknabio', 'whatsap', 'telegram', 'otari[oa]', 'babaca', 'imbecil', 'fuck', 'bitch', 'nigger', 'nigga', 'fagg', 'pussy(?!cat)', 'asshole',
  'whore', 'cocksuck', 'dickhead', 'bigdick', 'mydick',
];
const COLADAS_RE = new RegExp([...COLADAS.map(traduzir), 'vtm?nc', 'fdp', 'pqp', 'vsf'].join('|'));

// Longas e inconfundíveis: valem no meio de qualquer palavra, também no comentário
// ("vaisefoder"), e no apelido com tudo grudado, sem espaço nem número ("hit12345ler", "Oscar
// Alho"). Termo curto não entra: "Homer Da" grudado contém "merda" e "Ana Zita" contém "nazi".
const LONGAS_RE = new RegExp(
  [
    'caralh', 'buceta', 'nazista', 'estupr', 'pedofil', 'boquete', 'punheta', 'vaisef[ou]d', 'vaitomarnocu', 'tomanocu',
    'filh[oa]d[ae]puta', 'putaquepariu', 'arombado', 'masturb', 'voutematar', 'vaisematar',
    '(odeio|matar|matadorde|morte(ao|aos|as)?)(judeu|negr[oa]|pret[oa]|gay|nordestin|mulher|baian[oa])', 'h[il]tler',
    // Trocadilho: inofensivo escrito, palavrão quando o Teddy lê em voz alta
    'paulatejand', '[ck]u[ck]abelud', 'aquinorego', 'jacintoleiteaq', 'deidecosta', 'jali[mn](r|h)abe[iy]', 'pauladentro',
    'paulano[ck]u>', 'isa[ck]rola', 'ditadoburaco', 'alanbida', 'zecagado',
  ].map(traduzir).join('|')
);

// Ambíguos ou ofensa leve: no comentário passam, no apelido vira "amigo".
const SO_NO_APELIDO_RE = compilar([
  'otari[oa]s?', 'babacas?', 'imbeci(l|s)', 'idiotas?', 'trouxas?', 'escrot[oa]s?', 'cabaco', 'kid_bengala', 'bichas?', 'bixas?',
  'comedor de (casada|novinha|mae)*', 'mat[ae] (pret|judeu|gay|nordestin)*', 'traficantes?', 'racistas?',
  'tarad[oa]s?', 'sexo', 'waffen*',
  '^(o |a )?(rola|rolao|pica|picao|pau|pauzao|cacete|piranha|rapariga|xana)$',
  '(rola|rolao)$',
]);

// ═════════════════════════ Desmascarar o texto ═════════════════════════

// Letras de outros alfabetos (e de "fontes" de apelido) que se passam por latinas. As que têm
// decomposição Unicode (𝓹, ｐ, ⓟ, ᵖ) não precisam estar aqui: o NFKD já as resolve.
const PARECIDAS = {
  a: 'аαΛᴀɑɐʌⱥ₳ᗩ', b: 'ьвβʙɓƀ฿ᗷ', c: 'сϲᴄƈ¢₵ᑕ', d: 'ԁđɖɗðᴅᗪ', e: 'еєεΣᴇəǝɛɇ€ᗴ', f: 'ƒꜰ₣ᖴ', g: 'ɡԍɢɠ₲', h: 'нһΗʜɦħⱨᕼ',
  i: 'іιɪıɩ', j: 'јᴊȷᒍ', k: 'кκᴋƙ₭ⱪ', l: 'ӏλłʟɭ£ⱡᒪ', m: 'мᴍɱ₥ᗰ', n: 'иηΝɴŋɲ₦ᑎ', o: 'оοσøᴏɵө', p: 'рρпᴘƥ₱₽ᑭ', q: 'ԛɋᑫ',
  r: 'гяʀɾɽɹᖇ', s: 'ѕςꜱʂ₴ᔕ', t: 'тτᴛƭŧʇ₮', u: 'υμᴜʉʊᑌ', v: 'νѵᴠʋᐯ', w: 'ѡωԝᴡɯ₩ᗯ', x: 'хχӿ᙭', y: 'уүγʏɏ¥', z: 'ᴢʐƶⱬᘔ',
  '.': '。',
};
const LATINA = new Map(Object.entries(PARECIDAS).flatMap(([latina, iguais]) => [...iguais].map((c) => [c, latina])));

// 🅐-🅩, 🅰-🆉 e 🇦-🇿: os blocos seguem a ordem do alfabeto
const BLOCOS = [0x1f150, 0x1f170, 0x1f1e6];

function paraLatina(c) {
  const direta = LATINA.get(c) ?? LATINA.get(c.toLowerCase());
  if (direta) return direta;
  const codigo = c.codePointAt(0);
  const inicio = BLOCOS.find((b) => codigo >= b && codigo < b + 26);
  return inicio ? String.fromCharCode(97 + codigo - inicio) : c;
}

/** Minúsculo, sem acento, sem caractere invisível e com letras latinas. Mantém a pontuação. */
const desmascarar = (texto) =>
  texto
    .normalize('NFKD')
    .replace(/[\p{M}\p{Default_Ignorable_Code_Point}]/gu, '')
    // Um par é bandeira de país (🇨🇺 não é "cu"); fora disso são letras
    .replace(/\p{Regional_Indicator}+/gu, (r) => (r.length === 4 ? ' ' : r))
    .replace(/[\u0080-\u{10FFFF}]/gu, paraLatina)
    .toLowerCase();

// Letra repetida em mistura com a sua troca: "o0o", "a4a"
const REPETIDAS_RE = new RegExp(Object.values(TROCAS).map((classe) => `[${classe}]{3,}`).join('|'), 'g');

/** Só letras, números e um espaço entre palavras: a forma em que as listas são procuradas. */
const emPalavras = (texto) =>
  texto
    .replace(/(?<=[a-z0-9])[!|](?=[a-z0-9])/g, '1') // "h!tler"
    .replace(/@/g, '4')
    .replace(/\$/g, '5')
    .replace(/[^a-z0-9]+/g, ' ')
    // Letra repetida fica com duas, também quando está solta ("k k k k"): as listas não
    // precisam de mais, e uma enxurrada de letras iguais não custa tempo na regex
    .replace(/([a-z0-9])\1{2,}/g, '$1$1')
    .replace(REPETIDAS_RE, (letras) => letras.slice(0, 2))
    .replace(/(?<![a-z0-9])([a-z0-9])(?: \1){2,}(?![a-z0-9])/g, '$1 $1')
    .replace(/(?<![a-z0-9])\d{2,}(?![a-z0-9])/g, ' ') // "80574" é número, não "bosta"
    .replace(/ +/g, ' ')
    .trim();

// ═════════════════════════ Regras sobre a pontuação original ═════════════════════════

const URL_RE = /https?:\/\/|www\.|\b[\w-]{1,63}\.(?:com|net|org|io|br|xyz|shop|link|me|tv|app|gg|site|online|store|bet|vip|info|click|ly|ru|porn)\b/;
const SEGUE_ARROBA_RE = /\b(?:sig[ao]\w*|segue)\s+@|@[\w.]{2,30} (?:no|na|do) (?:insta|face|kwai|youtube|twitch)/;
// "golpe . com": só no fim ou seguido de ".br" ou "/" ("cheguei . com sono" não é link)
const LINK_ESPACADO_RE = /[a-z0-9]{3} ?\. ?com(?: ?\. ?br\b| ?\/| ?$)/;
// Telefone com DDD ("(11) 98765-4321") ou celular com hífen: spam, ou o número de alguém exposto
const TELEFONE_RE = /(?<!\d)(?:\(?\d{2}\)?[ .-]?9?\d{4}[ .-]?\d{4}|9\d{4}[ .-]\d{4})(?!\d)/;
// Força a exibição de trás para frente: "arrop" aparece como "porra" no card
const INVERTIDO_RE = /[\u202D\u202E]/;
// Sem o til vira "cono", que é outra palavra
const CONHO_RE = /(?<!\p{L})co+ñ+o+s?(?!\p{L})/iu;

const listado = (palavras) =>
  ABREVIACOES_RE.test(palavras) ||
  PROIBIDOS.some((lista) => lista.test(palavras)) ||
  CONTRA_PESSOA_OU_GRUPO_RE.test(palavras.replace(GRUPOS_RE, '@'));

/** Procura as listas num texto já desmascarado (que ainda tem a pontuação). */
function temTermoProibido(texto) {
  const palavras = emPalavras(texto);
  if (listado(palavras) || PARTIDAS_RE.test(palavras) || LONGAS_RE.test(palavras)) return true;

  // Sem a pontuação do meio da palavra: "vi.ado", "bu-ce-ta"
  const semPontos = texto.replace(/(?<=[a-z0-9])[._*'~-]+(?=[a-z0-9])/g, '');
  if (semPontos !== texto && listado(emPalavras(semPontos))) return true;

  // Letras soltas: "v i a d o", "v-t-n-c", "p🔥o🔥r🔥r🔥a" (o emoji já virou espaço). Como a letra
  // vizinha pode ser uma palavra ("é p o r r a"), vale também a busca em qualquer ponto.
  const soltas = palavras.match(/(?<![a-z0-9])[a-z0-9](?: [a-z0-9]){2,}(?![a-z0-9])/g) || [];
  if (soltas.map((s) => s.replace(/ /g, '')).some((s) => listado(s) || COLADAS_RE.test(s))) return true;

  // "c#" e "r&b" são inocentes: com menos de quatro caracteres, só o asterisco conta como letra coberta
  const pedacos = texto.match(/[a-z0-9@$!*#%&]+/g) || [];
  return pedacos.some((pedaco) => {
    const c = pedaco.replace(/^[^a-z]+/, ''); // "#disco" e "*risos*" começam por símbolo
    if (!/[*#%&]/.test(c) || c.length > 12 || (c.length < 4 && !c.includes('*'))) return false;
    const escrito = c.replace(/[#%&]/g, '*').replace(/@/g, '4').replace(/\$/g, '5').replace(/!/g, '1');
    return COBERTAS.some((palavra) => cobre(escrito, palavra));
  });
}

// ═════════════════════════ O que o resto do sistema usa ═════════════════════════

const COMENTARIO_MAX = 200;

/**
 * A forma única do comentário que o sistema usa: é ela que a moderação analisa, que a IA
 * recebe e que o overlay mostra. Antes a moderação e a IA viam só os primeiros 200
 * caracteres, mas o overlay mostrava o texto inteiro — um link depois do corte passava
 * sem ninguém olhar.
 */
export function prepararComentario(texto) {
  const limpo = String(texto || '')
    .replace(/[\r\n\t]+/g, ' ')
    // eslint-disable-next-line no-control-regex -- remover caracteres de controle é o objetivo
    .replace(/[\u0000-\u001F\u007F]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  return Array.from(limpo).slice(0, COMENTARIO_MAX).join('').trim();
}

/** true se a pessoa fala em se machucar ou em morrer: o operador precisa saber. */
export const pedeAjuda = (texto) => PEDIDO_DE_AJUDA_RE.test(emPalavras(desmascarar(String(texto || ''))));

/**
 * true se o texto não deve ir para a voz nem para o overlay: link, spam, palavrão, conteúdo
 * sexual, ódio, ameaça, suicídio, arma ou droga. Vale para comentário e para a fala do Teddy.
 */
export function textoBloqueado(texto) {
  const bruto = String(texto || '');
  if (!bruto.trim()) return false;
  if (INVERTIDO_RE.test(bruto) || CONHO_RE.test(bruto.normalize('NFC'))) return true;
  const limpo = desmascarar(bruto);
  if (URL_RE.test(limpo) || SEGUE_ARROBA_RE.test(limpo) || LINK_ESPACADO_RE.test(limpo) || TELEFONE_RE.test(limpo)) return true;
  return temTermoProibido(limpo);
}

// "VaiSeFoder" -> "Vai Se Foder"; "NAZIBr" -> "NAZI Br"
const separarMaiusculas = (nome) =>
  nome
    .normalize('NFKC')
    .replace(/([\p{Ll}\d])(\p{Lu})/gu, '$1 $2')
    .replace(/(\p{Lu})(\p{Lu}\p{Ll})/gu, '$1 $2');

/**
 * Versão rígida, para apelido: além do que barra num comentário, procura termo colado no meio
 * da palavra e termo ambíguo. O apelido é falado sem contexto e sem ninguém revisar antes, e o
 * custo de errar é só chamar a pessoa de "amigo".
 */
export function apelidoBloqueado(nome) {
  const bruto = String(nome || '');
  if (textoBloqueado(bruto)) return true;
  const separado = desmascarar(separarMaiusculas(bruto));
  if (temTermoProibido(separado) || SO_NO_APELIDO_RE.test(emPalavras(separado).replace(/\d+/g, '').trim())) return true;

  const limpo = desmascarar(bruto);
  if (/(?<!\d)1488(?!\d)/.test(limpo)) return true; // código neonazista
  const palavras = emPalavras(limpo);
  const semNumeros = palavras.replace(/\d+/g, '');
  if (COLADAS_RE.test(palavras) || COLADAS_RE.test(semNumeros)) return true;
  if (LONGAS_RE.test(palavras.replace(/ /g, '')) || LONGAS_RE.test(semNumeros.replace(/ /g, ''))) return true;
  // Enfeite de apelido: "xXcuXx"
  return listado(palavras.replace(/(?<![a-z0-9])x+|x+(?![a-z0-9])/g, ''));
}

// Aquecimento: o Node só compila uma regex na primeira vez que ela é usada, e compilar todas
// estas leva centenas de milissegundos. Feito aqui, o custo fica na partida; sem isto, o
// overlay e a voz congelavam no primeiro comentário da live. O segundo texto não é enfeite:
// palavra longa seguida de emoji faz o V8 compilar tudo outra vez (uns 70 ms, medidos).
for (const nome of ['Teddy', 'TeddyTravolta 🕺']) {
  apelidoBloqueado(nome);
  pedeAjuda(nome);
}
