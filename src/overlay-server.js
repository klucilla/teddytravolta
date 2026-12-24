// Servidor do overlay: express serve overlay/index.html e um WebSocket
// envia os eventos de agradecimento para o navegador (Browser Source do OBS).
import { timingSafeEqual } from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import express from 'express';
import { WebSocketServer } from 'ws';
import { ROOT_DIR, config, log } from './config.js';
import { respondeChat } from './frases.js';

// Quantos overlays podem ficar conectados ao mesmo tempo (o OBS usa um por cena).
const MAX_CLIENTES = 20;
// Cliente que não está lendo (aba travada) não acumula mensagem sem limite na memória.
const MAX_BUFFER_CLIENTE = 1024 * 1024;

/**
 * Aceita só a página servida por este mesmo servidor (ou cliente sem Origin, como scripts).
 * O navegador deixa qualquer site abrir WebSocket para localhost; sem esta checagem, uma
 * aba qualquer do streamer podia conectar, ouvir os eventos e mandar lixo para o processo.
 */
export function mesmaOrigem(origin, host) {
  if (!origin) return true;
  try {
    return new URL(origin).host === host;
  } catch {
    return false;
  }
}

/**
 * Confere a senha opcional do overlay (OVERLAY_TOKEN) na URL da conexão: ?token=<senha>.
 * Sem senha configurada, qualquer cliente que passe pela checagem de origem entra (o
 * servidor só escuta nesta máquina por padrão). Comparação em tempo constante.
 */
export function tokenValido(urlRequisicao, esperado) {
  if (!esperado) return true;
  let recebido;
  try {
    recebido = new URL(urlRequisicao || '/', 'http://localhost').searchParams.get('token') || '';
  } catch {
    return false;
  }
  const a = Buffer.from(recebido);
  const b = Buffer.from(esperado);
  return a.length === b.length && timingSafeEqual(a, b);
}

export class OverlayServer {
  constructor() {
    this.app = express();
    this.app.use(express.static(path.join(ROOT_DIR, 'overlay')));
    this.server = http.createServer(this.app);
    this.estadoAtual = () => []; // mensagens que um overlay recém-conectado precisa receber
    this.wss = new WebSocketServer({
      server: this.server,
      maxPayload: 1024, // o overlay só recebe; nada grande precisa chegar aqui
      verifyClient: ({ origin, req }) =>
        mesmaOrigem(origin, req.headers.host) &&
        tokenValido(req.url, config.overlayToken) &&
        this.wss.clients.size < MAX_CLIENTES,
    });
    this.wss.on('error', (e) => log('overlay', `erro no servidor WebSocket: ${e.message}`));

    this.wss.on('connection', (ws) => {
      // Sem este ouvinte, um frame inválido ou grande demais virava exceção não tratada
      // e derrubava o processo no meio da live.
      ws.on('error', (e) => log('overlay', `erro num cliente: ${e.message}`));
      log('overlay', `cliente conectado (${this.wss.clients.size} no total)`);
      ws.on('close', () => log('overlay', 'cliente desconectado'));
      // Um overlay recarregado recebe na hora o estado atual (configuração, meta, desafio
      // em andamento). Antes a barra de meta só voltava em até 20s e o card do desafio sumia.
      this.#enviar(ws, this.#configOverlay());
      try {
        for (const msg of this.estadoAtual()) this.#enviar(ws, msg);
      } catch (e) {
        log('overlay', `não consegui montar o estado para o novo cliente: ${e.message}`);
      }
    });
  }

  /** Quantos overlays estão conectados agora. */
  get clientes() {
    return this.wss.clients.size;
  }

  /** Define quem informa o estado atual (meta, desafio...) para overlays que conectarem. */
  definirEstado(fn) {
    this.estadoAtual = fn;
  }

  // O banner do overlay promete coisas ("comenta que o Teddy responde", "vinheta"). Ele só
  // mostra a promessa se o recurso estiver de fato disponível agora.
  // temMeta e desafioAberto dizem o que NÃO vale mais: sem isso, o card de um desafio encerrado
  // (live caiu, alguém venceu) e a barra de uma meta desligada ficavam na tela.
  #configOverlay() {
    let tipos = [];
    try {
      tipos = this.estadoAtual().map((m) => m.type);
    } catch (e) {
      log('overlay', `não consegui ler o estado atual: ${e.message}`);
    }
    return {
      type: 'overlay_config',
      temMeta: tipos.includes('meta_progress'),
      desafioAberto: tipos.includes('challenge'),
      respondeChat: respondeChat(),
      agradeceFollows: config.thankFollows,
      agradeceLikes: config.thankLikes,
      temVinheta: config.chant || (!!config.jingleFile && fs.existsSync(config.jingleFile)),
    };
  }

  /** Reenvia a configuração (ex.: a IA caiu ou voltou) para todos os overlays. */
  atualizarConfig() {
    this.broadcast(this.#configOverlay());
  }

  #enviar(ws, mensagem) {
    if (ws.readyState !== 1) return;
    if (ws.bufferedAmount > MAX_BUFFER_CLIENTE) return; // cliente travado: pula, não acumula
    ws.send(JSON.stringify(mensagem));
  }

  start() {
    return new Promise((resolve, reject) => {
      this.server.once('error', reject);
      // Escuta apenas no host configurado (padrão 127.0.0.1: não expõe à rede local)
      this.server.listen(config.overlayPort, config.overlayHost, () => {
        this.server.off('error', reject);
        this.server.on('error', (e) => log('overlay', `erro no servidor HTTP: ${e.message}`));
        const sufixo = config.overlayToken ? '/?token=<sua OVERLAY_TOKEN>' : '';
        log('overlay', `http://localhost:${config.overlayPort}${sufixo} (Browser Source do OBS)`);
        if (config.overlayHost !== '127.0.0.1' && config.overlayHost !== 'localhost' && !config.overlayToken) {
          log('overlay', '⚠ overlay aberto para a rede sem OVERLAY_TOKEN: qualquer máquina da rede pode ver os eventos');
        }
        resolve(undefined);
      });
    });
  }

  /** Envia um anúncio para todos os overlays conectados. */
  broadcast(announcement) {
    for (const client of this.wss.clients) this.#enviar(client, announcement);
  }

  stop() {
    for (const client of this.wss.clients) client.close();
    this.server.close();
  }
}
