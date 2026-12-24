// Painel do operador (navegador). Textos vindos da live (apelidos, frases) entram SEMPRE
// por textContent: nada de innerHTML com dado de terceiros.
(() => {
  // A senha chega no #fragmento da URL (não vai ao servidor), fica nesta aba e sai da URL
  const doFragmento = new URLSearchParams(location.hash.slice(1)).get('token');
  if (doFragmento) {
    sessionStorage.setItem('teddyPainelToken', doFragmento);
    history.replaceState(null, '', location.pathname);
  }
  const token = sessionStorage.getItem('teddyPainelToken') || '';

  const $ = (id) => document.getElementById(id);
  const texto = (id, valor) => ($(id).textContent = valor);
  const nomes = {
    gift: 'presente', follow: 'follow', share: 'compartilhamento', comment: 'comentário', join: 'entrada',
    likes: 'likes', milestone: 'marco', meta: 'meta', challenge: 'desafio', challenge_win: 'vencedor do desafio',
    idle: 'fala de engajamento', retorno: 'retorno', memoria: 'memória', coletiva: 'boas-vindas coletivas',
  };
  const nome = (tipo) => nomes[tipo] || tipo;
  let apresentacaoAtual = null;

  function aviso(msg) {
    $('aviso').hidden = !msg;
    texto('aviso', msg || '');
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

  function mostrar(e) {
    chip('s-live', e.live.noAr ? (e.live.modo === 'simulador' ? 'simulador' : 'no ar') : 'desconectado', e.live.noAr ? 'ok' : 'ruim');
    chip('s-obs', e.obs.conectado ? (e.obs.manual ? 'cena manual' : 'conectado') : 'desconectado', e.obs.conectado ? (e.obs.manual ? 'alerta' : 'ok') : 'ruim');
    const ia = !e.ia.configurada ? ['desligada', ''] : e.ia.silenciada ? ['silenciada', 'alerta'] : e.ia.disponivel ? [e.ia.chatSuspenso ? 'sem chat' : 'ativa', e.ia.chatSuspenso ? 'alerta' : 'ok'] : ['fora do ar', 'ruim'];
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
    $('b-suspender-chat').disabled = !e.ia.configurada || e.ia.chatSuspenso;
    $('b-retomar-chat').disabled = !e.ia.chatSuspenso;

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

  async function chamar(url, opcoes = {}) {
    const r = await fetch(url, {
      ...opcoes,
      headers: { Authorization: `Bearer ${token}`, ...(opcoes.body ? { 'Content-Type': 'application/json' } : {}) },
    });
    if (r.status === 401) throw new Error('Senha do painel ausente ou errada: abra pela URL que aparece no console do Teddy.');
    return r.json();
  }

  // Polling de 1s sem sobrepor pedidos
  let ocupado = false;
  async function atualizar() {
    if (ocupado) return;
    ocupado = true;
    try {
      mostrar(await chamar('/api/estado'));
      aviso('');
    } catch (e) {
      aviso(e.message.includes('Senha') ? e.message : 'Sem contato com o Teddy (o programa está rodando?)');
    } finally {
      ocupado = false;
    }
  }

  async function comando(acao, extra = {}) {
    try {
      const r = await chamar('/api/comando', { method: 'POST', body: JSON.stringify({ acao, ...extra }) });
      texto('retorno', r.mensagem || '');
      atualizar();
    } catch (e) {
      texto('retorno', e.message);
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

  if (!token) aviso('Abra o painel pela URL que aparece no console do Teddy (ela traz a senha).');
  atualizar();
  setInterval(atualizar, 1000);
})();
