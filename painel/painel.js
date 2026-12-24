// Painel do operador (navegador). Textos vindos da live (apelidos, frases) entram SEMPRE
// por textContent: nada de innerHTML com dado de terceiros.
(() => {
  // A senha chega no #fragmento da URL (não vai ao servidor), fica nesta aba e sai da URL
  let token = '';
  function lerSenha() {
    const doFragmento = new URLSearchParams(location.hash.slice(1)).get('token');
    if (doFragmento) {
      sessionStorage.setItem('teddyPainelToken', doFragmento);
      history.replaceState(null, '', location.pathname);
    }
    token = sessionStorage.getItem('teddyPainelToken') || '';
  }
  lerSenha();

  const $ = (id) => document.getElementById(id);
  const texto = (id, valor) => ($(id).textContent = valor);
  const nomes = {
    gift: 'presente', follow: 'follow', share: 'compartilhamento', comment: 'comentário', join: 'entrada',
    likes: 'likes', milestone: 'marco', meta: 'meta', challenge: 'desafio', challenge_win: 'vencedor do desafio',
    idle: 'fala de engajamento', retorno: 'retorno', memoria: 'memória', coletiva: 'boas-vindas coletivas',
  };
  const nome = (tipo) => nomes[tipo] || tipo;
  let apresentacaoAtual = null;
  const SEM_CONTATO = 'Sem contato com o Teddy (o programa está rodando?)';
  const PRAZO_MS = 4000; // o Teddy responde em milissegundos; passou disso, está travado ou fechado

  function aviso(msg) {
    if ($('aviso').textContent === msg) return; // regravar a cada segundo faria o leitor de tela repetir
    $('aviso').hidden = !msg;
    texto('aviso', msg);
  }
  function chip(id, valor, classe) {
    const el = $(id);
    el.textContent = valor;
    el.className = classe;
  }
  function lista(id, itens) {
    const el = $(id);
    el.replaceChildren(...itens.map((t) => Object.assign(document.createElement('li'), { textContent: t })));
  }

  // Botões que se alternam: quando um se desliga, o foco do teclado vai para o outro
  const PARES = {
    'b-pausar': 'b-retomar', 'b-retomar': 'b-pausar',
    'b-silenciar': 'b-reativar', 'b-reativar': 'b-silenciar',
    'b-suspender-chat': 'b-retomar-chat', 'b-retomar-chat': 'b-suspender-chat',
  };

  // Sem estado novo, o que está na tela é velho: fica apagado e nenhum botão promete efeito
  function semEstado(msg) {
    aviso(msg);
    document.body.classList.toggle('desatualizado', true);
    for (const b of document.querySelectorAll('button')) b.disabled = true;
  }

  function mostrar(e) {
    const comFoco = document.activeElement?.id;
    document.body.classList.toggle('desatualizado', false);
    chip('s-live', e.live.noAr ? (e.live.modo === 'simulador' ? 'simulador' : 'no ar') : 'desconectado', e.live.noAr ? 'ok' : 'ruim');
    chip('s-obs', e.obs.conectado ? (e.obs.manual ? 'cena manual' : 'conectado') : 'desconectado', e.obs.conectado ? (e.obs.manual ? 'alerta' : 'ok') : 'ruim');
    const ia = !e.ia.configurada ? ['desligada', ''] : e.ia.silenciada ? ['silenciada', 'alerta'] : e.ia.disponivel ? (!e.ia.comentarios ? ['só nas frases', 'ok'] : e.ia.chatSuspenso ? ['sem chat', 'alerta'] : ['ativa', 'ok']) : ['fora do ar', 'ruim'];
    chip('s-ia', ia[0], ia[1]);
    chip('s-voz', e.voz.emPausa ? 'em pausa (falhas)' : 'ok', e.voz.emPausa ? 'ruim' : 'ok');
    chip('s-fila', `${e.fila.estado} · ${e.fila.tamanho}`, e.fila.estado === 'pausada' ? 'alerta' : 'ok');
    texto('s-espectadores', String(e.live.espectadores));

    const ap = e.fila.apresentacao;
    apresentacaoAtual = ap ? ap.id : null;
    texto('falando-quem', ap ? `${nome(ap.tipo)}${ap.quem ? ' · ' + ap.quem : ''}` : '—');
    texto('falando-frase', ap ? ap.frase : e.fila.estado === 'pausada' ? 'Pausado pelo operador.' : 'O Teddy está quieto.');
    $('b-interromper').disabled = !ap;
    $('b-pausar').disabled = e.fila.estado === 'pausada';
    $('b-retomar').disabled = e.fila.estado !== 'pausada';
    $('b-silenciar').disabled = !e.ia.configurada || e.ia.silenciada;
    $('b-reativar').disabled = !e.ia.silenciada;
    $('b-suspender-chat').disabled = !e.ia.configurada || !e.ia.comentarios || e.ia.chatSuspenso;
    $('b-retomar-chat').disabled = !e.ia.chatSuspenso;
    // Estes dois ficam sempre ligados: se não der, a resposta do comando explica por quê
    $('b-desafio').disabled = false;
    $('b-danca').disabled = false;
    if (PARES[comFoco] && $(comFoco).disabled) $(PARES[comFoco]).focus();

    lista('proximos', e.fila.proximos.map((p) => `${nome(p.tipo)}${p.quem ? ' · ' + p.quem : ''}`));
    texto('fila-info', e.fila.tamanho
      ? `${e.fila.tamanho} na fila (${e.fila.protegidos} protegidos) · o mais antigo espera há ${e.fila.maisAntigoSeg}s`
      : 'Fila vazia.');
    texto('meta', e.meta ? e.meta.label : 'Meta desligada.');
    texto('desafio', e.desafio ? `Desafio valendo: "${e.desafio.trigger}" (${e.desafio.overlaySeconds}s)` : '');
    lista('contadores', [
      `anúncios: ${e.contadores.anuncios}`,
      `descartes: ${e.contadores.descartes}`,
      ...Object.entries(e.contadores.eventos).map(([t, n]) => `${nome(t)}: ${n}`),
    ]);
    lista('descartes', e.descartesRecentes.map((d) => `${nome(d.tipo)}${d.quem ? ' · ' + d.quem : ''}`));
    texto('desempenho', `atraso do processo: p95 ${e.desempenho.atrasoP95ms} ms · p99 ${e.desempenho.atrasoP99ms} ms`);
    texto('diretor', !e.diretor ? 'Diretor automático desligado (timers fixos de ocioso e desafio).'
      : `Diretor: ritmo ${e.diretor.ritmo} (${e.diretor.comentariosMin} coment./min, ${e.diretor.entradas2min} entradas em 2 min)` +
        ` · última decisão: ${e.diretor.ultimaDecisao}` + (e.diretor.haSeg !== null ? ` há ${e.diretor.haSeg}s` : ''));
    texto('cortes', !e.cortes ? 'Central de cortes desligada.'
      : `Cortes: ${e.cortes.marcados} destaque(s) marcado(s)` +
        (e.cortes.perdidos ? ` · ${e.cortes.perdidos} perdido(s) (OBS não estava gravando)` : '') +
        (e.cortes.ultimo ? ` · último: ${e.cortes.ultimo.rotulo}` : ''));
    texto('memoria', !e.memoria ? 'Memória de espectadores desligada.'
      : `Memória ${e.memoria.estado} · ${e.memoria.pessoas} pessoa(s) com adesão · ${e.memoria.pendentes} a gravar` +
        (e.memoria.liveConfirmada ? '' : ' · sem live real confirmada') +
        (e.memoria.lentas ? ` · ${e.memoria.lentas} operação(ões) lenta(s)` : ''));
  }

  // Todo erro sai daqui com um texto pronto para mostrar ao operador
  async function chamar(url, opcoes = {}) {
    let r;
    try {
      r = await fetch(url, {
        ...opcoes,
        headers: { Authorization: `Bearer ${token}`, ...(opcoes.body ? { 'Content-Type': 'application/json' } : {}) },
        signal: AbortSignal.timeout(PRAZO_MS), // sem prazo, um Teddy travado congelava o painel com tudo "ok"
      });
    } catch {
      throw new Error(SEM_CONTATO);
    }
    if (r.status === 401) throw new Error('Senha do painel ausente ou errada: abra pela URL que aparece no console do Teddy.');
    try {
      return await r.json();
    } catch {
      throw new Error(`Resposta inesperada do Teddy (HTTP ${r.status}).`);
    }
  }

  // Polling de 1s sem sobrepor pedidos
  let ocupado = false;
  async function atualizar() {
    if (ocupado) return;
    ocupado = true;
    try {
      const estado = await chamar('/api/estado');
      mostrar(estado);
      aviso('');
    } catch (e) {
      semEstado(e.message);
    } finally {
      ocupado = false;
    }
  }

  function retorno(msg, deuCerto) {
    texto('retorno', msg);
    $('retorno').className = `retorno${deuCerto ? '' : ' ruim'}`;
  }
  async function comando(acao, extra = {}) {
    retorno('Enviando…', true); // também faz o leitor de tela repetir uma resposta igual à anterior
    try {
      const r = await chamar('/api/comando', { method: 'POST', body: JSON.stringify({ acao, ...extra }) });
      retorno(r.mensagem || '', r.ok && r.feito !== false);
      atualizar();
    } catch (e) {
      retorno(e.message, false);
    }
  }

  const ligar = (id, acao) => $(id).addEventListener('click', () => comando(acao));
  ligar('b-pausar', 'pausar');
  ligar('b-retomar', 'retomar');
  ligar('b-silenciar', 'silenciar_ia');
  ligar('b-reativar', 'reativar_ia');
  ligar('b-suspender-chat', 'suspender_chat');
  ligar('b-retomar-chat', 'retomar_chat');
  ligar('b-desafio', 'desafio_agora');
  ligar('b-danca', 'proxima_danca');
  // Interromper leva o id da fala que está na tela: não corta a próxima por atraso do polling
  $('b-interromper').addEventListener('click', () => comando('interromper', { id: apresentacaoAtual }));

  // Teddy reiniciado = senha nova. Colar a URL nova na mesma aba só troca o #fragmento, e o
  // navegador não recarrega a página: sem isto o painel seguia recusado com a senha velha.
  addEventListener('hashchange', () => {
    lerSenha();
    atualizar();
  });

  atualizar();
  setInterval(atualizar, 1000);
})();
