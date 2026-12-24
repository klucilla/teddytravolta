// Memória de espectadores (MEMORIA_ENABLED): o Teddy lembra de quem PEDIU para ser lembrado
// e cumprimenta essa pessoa quando ela volta em outra live ("Olha quem voltou: ...!").
//
// Privacidade (desenho revisado com uma segunda opinião antes de implementar):
// - só por adesão: a pessoa digita !lembrar no chat; !esquecer apaga na hora;
// - nada de apelido, @, texto de chat, presentes ou valores: só uma chave pseudônima
//   (HMAC-SHA256 do id numérico do TikTok com uma chave secreta local), datas, número de
//   lives e a última sala. O apelido falado vem do evento da hora, nunca do banco;
// - o arquivo fica em DADOS_DIR (fora da pasta do projeto, que pode ir para backup na nuvem);
// - quem some por MEMORIA_RETENCAO_DIAS é apagado na inicialização;
// - adesão e esquecimento são gravados NA HORA; a confirmação só sai depois de gravar;
// - só lives reais (sala confirmada) contam; simulador e ensaio nunca abrem a memória.
//
// SQLite síncrono (node:sqlite) no próprio processo: as operações são minúsculas. Mesmo
// assim tudo é medido, e o painel mostra se alguma passar do esperado.
import { createHmac, randomBytes } from 'node:crypto';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { log as logPadrao } from './config.js';

/** Versão do aviso de privacidade em vigor quando a pessoa aderiu (guardada com a adesão). */
export const AVISO_VERSAO = 1;

const ARQ_BANCO = 'memoria.sqlite';
const ARQ_CHAVE = 'memoria.chave';
const ARQ_TRAVA = 'memoria.trava';

const LIMITE_TRANSACAO_MS = 50;
const LIMITE_CONSULTA_MS = 10;
const MAX_CACHE = 50000; // pessoas vistas nesta execução (só chaves pseudônimas, em memória)
const FUTURO_MAX_MS = 30 * 1000;
const IDADE_MAX_MS = 2 * 60 * 1000;

/** '!lembrar' / '!esquecer' (o comentário inteiro é só o comando), ou null. */
export function comandoDeMemoria(texto) {
  const t = String(texto ?? '')
    .normalize('NFKC')
    .trim()
    .toLowerCase();
  if (t === '!lembrar') return 'lembrar';
  if (t === '!esquecer') return 'esquecer';
  return null;
}

/**
 * Instante do comando em ms, ou null se não der para confiar nele. O TikTok manda
 * `common.createTime` como texto, ora em ms (13 dígitos), ora em s (10). Um comando sem
 * horário, do futuro, de antes desta execução ou com mais de 2 minutos é recusado: a
 * reconexão reenvia mensagens antigas, e um "!lembrar" velho não pode desfazer um
 * "!esquecer" novo.
 */
export function instanteDoComando(criadoEm, { agora, inicio }) {
  const s = String(criadoEm ?? '').trim();
  if (!/^(\d{10}|\d{13})$/.test(s)) return null;
  const ms = s.length === 13 ? Number(s) : Number(s) * 1000;
  if (ms > agora + FUTURO_MAX_MS || ms < inicio || agora - ms > IDADE_MAX_MS) return null;
  return ms;
}

// Trava da pasta de dados: um processo por vez (dois Teddys gravando no mesmo banco
// desfariam o "esquecer" um do outro). Criação atômica (flag 'wx'); trava de processo
// morto é retomada.
function processoVivo(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return /** @type {NodeJS.ErrnoException} */ (e).code === 'EPERM';
  }
}

// Travas que ESTE processo segura (uma trava com o nosso PID fora desta lista é sobra de um
// processo antigo que teve o mesmo número)
const travasNossas = new Set();

/** Pega a trava da pasta. Devolve a função que solta, ou { ocupadaPor: pid }. */
export function travarPasta(dir) {
  const arq = path.resolve(dir, ARQ_TRAVA);
  for (let tentativa = 0; tentativa < 2; tentativa++) {
    try {
      fs.writeFileSync(arq, String(process.pid), { flag: 'wx' });
      travasNossas.add(arq);
      return {
        soltar() {
          travasNossas.delete(arq);
          try {
            if (fs.readFileSync(arq, 'utf8').trim() === String(process.pid)) fs.unlinkSync(arq);
          } catch {
            // já não existe
          }
        },
      };
    } catch (e) {
      if (/** @type {NodeJS.ErrnoException} */ (e).code !== 'EEXIST') throw e;
      const pid = Number(fs.readFileSync(arq, 'utf8').trim());
      const nossa = pid === process.pid;
      if (nossa && travasNossas.has(arq)) return { ocupadaPor: pid };
      if (!nossa && Number.isInteger(pid) && pid > 0 && processoVivo(pid)) return { ocupadaPor: pid };
      fs.rmSync(arq, { force: true }); // trava velha (processo encerrado à força)
    }
  }
  return { ocupadaPor: -1 };
}

/** Chave secreta local (32 bytes), criada na primeira vez. */
export function lerChaveSecreta(dir) {
  const arq = path.join(dir, ARQ_CHAVE);
  try {
    fs.writeFileSync(arq, randomBytes(32), { flag: 'wx', mode: 0o600 });
  } catch (e) {
    if (/** @type {NodeJS.ErrnoException} */ (e).code !== 'EEXIST') throw e;
  }
  const chave = fs.readFileSync(arq);
  if (chave.length !== 32) throw new Error(`${ARQ_CHAVE} corrompida (tamanho ${chave.length})`);
  return chave;
}

/** Abre o banco (cria a tabela) e aplica a retenção. */
export async function abrirBanco(dir, { somenteLeitura = false } = {}) {
  const { DatabaseSync } = await import('node:sqlite');
  const db = new DatabaseSync(path.join(dir, ARQ_BANCO), somenteLeitura ? { readOnly: true } : {});
  if (!somenteLeitura) {
    db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA synchronous = NORMAL;
      PRAGMA busy_timeout = 100;
      CREATE TABLE IF NOT EXISTS espectadores (
        chave TEXT PRIMARY KEY,
        primeira_vez INTEGER NOT NULL,
        ultima_vez INTEGER NOT NULL,
        lives INTEGER NOT NULL,
        ultima_sala TEXT,
        adesao_em INTEGER NOT NULL,
        aviso_versao INTEGER NOT NULL
      ) WITHOUT ROWID;
    `);
  }
  return db;
}

/**
 * Abre a memória. Devolve null (com uma linha de log) se não der: Node sem node:sqlite,
 * outro processo usando a pasta, arquivo corrompido.
 * @param {{ dir: string, retencaoDias?: number, agora?: () => number, log?: (area: string, msg: string) => void }} opcoes
 */
export async function abrirMemoria({ dir, retencaoDias = 180, agora = () => Date.now(), log = logPadrao }) {
  let trava = null;
  try {
    fs.mkdirSync(dir, { recursive: true });
    trava = travarPasta(dir);
    if (trava.ocupadaPor) {
      log('memoria', `⚠ memória desligada: a pasta de dados está em uso por outro processo (PID ${trava.ocupadaPor})`);
      return null;
    }
    const segredo = lerChaveSecreta(dir);
    const db = await abrirBanco(dir);
    return new Memoria({ db, segredo, trava, retencaoDias, agora, log });
  } catch (e) {
    trava?.soltar?.();
    const motivo = /** @type {NodeJS.ErrnoException} */ (e).code === 'ERR_UNKNOWN_BUILTIN_MODULE'
      ? 'este Node não tem node:sqlite (use o Node 22.13+ ou 24)'
      : e.message;
    log('memoria', `⚠ memória desligada: ${motivo}`);
    return null;
  }
}

/**
 * @typedef {{ lives: number, ultimaSala: string|null, cumprimentado: boolean }} Entrada
 */

export class Memoria extends EventEmitter {
  /** @param {{ db: any, segredo: Buffer, trava: any, retencaoDias: number, agora: () => number, log: Function }} p */
  constructor({ db, segredo, trava, retencaoDias, agora, log }) {
    super();
    this.db = db;
    this.segredo = segredo;
    this.trava = trava;
    this.agora = agora;
    this.log = log;
    this.inicio = agora();
    this.sala = null; // sala da live real em andamento (null: nenhuma confirmada)
    this.degradada = false;
    /** @type {Map<string, Entrada|null>} null = viu e não aderiu */
    this.cache = new Map();
    /** @type {Map<string, number>} chave -> última vez visto (gravação em lote) */
    this.pendentes = new Map();
    /** @type {Map<string, { t: number, msgId: string, acao: string }>} último comando aceito */
    this.ultimosComandos = new Map();
    this.medidas = { transacaoMaxMs: 0, consultaMaxMs: 0, lentas: 0 };

    this.sql = {
      buscar: db.prepare('SELECT lives, ultima_sala FROM espectadores WHERE chave = ?'),
      inserir: db.prepare(
        'INSERT INTO espectadores (chave, primeira_vez, ultima_vez, lives, ultima_sala, adesao_em, aviso_versao) VALUES (?, ?, ?, 1, ?, ?, ?)'
      ),
      apagar: db.prepare('DELETE FROM espectadores WHERE chave = ?'),
      // Só UPDATE: o lote nunca recria quem pediu para ser esquecido
      atualizar: db.prepare('UPDATE espectadores SET ultima_vez = ?, lives = ?, ultima_sala = ? WHERE chave = ?'),
      contar: db.prepare('SELECT count(*) AS n FROM espectadores'),
      reter: db.prepare('DELETE FROM espectadores WHERE ultima_vez < ?'),
    };
    const limite = agora() - retencaoDias * 24 * 60 * 60 * 1000;
    const apagados = Number(this.sql.reter.run(limite).changes);
    if (apagados > 0) log('memoria', `retenção: ${apagados} pessoa(s) sem aparecer há mais de ${retencaoDias} dias foram apagadas`);
    this.total = Number(this.sql.contar.get().n);
    log('memoria', `memória ligada (${this.total} pessoa(s) com adesão). Comandos no chat: !lembrar e !esquecer`);
  }

  /** Chave pseudônima do id numérico. */
  chaveDe(idNum) {
    return createHmac('sha256', this.segredo).update(String(idNum)).digest('hex');
  }

  /** Sala da live real confirmada (null: simulador, desconhecida). */
  definirSala(sala) {
    this.sala = sala ? String(sala) : null;
  }

  #medir(tipo, fn) {
    const t0 = performance.now();
    try {
      return fn();
    } finally {
      const ms = performance.now() - t0;
      const limite = tipo === 'transacao' ? LIMITE_TRANSACAO_MS : LIMITE_CONSULTA_MS;
      const campo = tipo === 'transacao' ? 'transacaoMaxMs' : 'consultaMaxMs';
      this.medidas[campo] = Math.max(this.medidas[campo], Math.round(ms));
      if (ms > limite) {
        this.medidas.lentas++;
        this.log('memoria', `⚠ ${tipo} lenta no banco: ${Math.round(ms)} ms (limite ${limite} ms)`);
      }
    }
  }

  #falhou(oQue, e) {
    if (!this.degradada) this.log('memoria', `⚠ memória em modo degradado (${oQue}: ${e.message}); a live segue normal`);
    this.degradada = true;
  }

  /** @returns {Entrada|null} */
  #entrada(chave) {
    if (this.cache.has(chave)) return this.cache.get(chave);
    const linha = this.#medir('consulta', () => this.sql.buscar.get(chave));
    const entrada = linha ? { lives: Number(linha.lives), ultimaSala: linha.ultima_sala, cumprimentado: false } : null;
    if (this.cache.size >= MAX_CACHE) {
      // Cheio: saem só os "viu e não aderiu" (quem aderiu guarda contagem ainda não gravada)
      for (const [k, v] of this.cache) if (v === null) this.cache.delete(k);
    }
    if (entrada || this.cache.size < MAX_CACHE) this.cache.set(chave, entrada);
    return entrada;
  }

  /**
   * Trata um comentário que pode ser !lembrar/!esquecer. null = não é comando (segue o fluxo
   * normal do chat). Senão: { acao, resultado, chave } quando gravou, ou { recusado }.
   * @param {{ idNum?: string|null, text?: string, criadoEm?: any, msgId?: any }} c
   */
  tratarComando(c) {
    const acao = comandoDeMemoria(c.text);
    if (!acao) return null;
    // !esquecer é sempre tentado: um erro de gravação passageiro (disco cheio, banco ocupado)
    // não pode fazer o Teddy ignorar pedidos de exclusão até o fim da live.
    if (this.degradada && acao !== 'esquecer') return { acao, recusado: 'memória em modo degradado' };
    if (!c.idNum) return { acao, recusado: 'sem id numérico do TikTok' };
    if (!this.sala) return { acao, recusado: 'fora de uma live real confirmada' };
    const t = instanteDoComando(c.criadoEm, { agora: this.agora(), inicio: this.inicio });
    if (t === null) return { acao, recusado: 'mensagem sem horário, antiga ou do futuro' };
    const msgId = String(c.msgId ?? '');
    const chave = this.chaveDe(c.idNum);
    const ultimo = this.ultimosComandos.get(chave);
    if (ultimo) {
      if (t < ultimo.t) return { acao, recusado: 'comando fora de ordem' };
      if (t === ultimo.t && msgId && msgId === ultimo.msgId) return { acao, recusado: 'comando repetido' };
      if (t === ultimo.t && acao === 'lembrar' && ultimo.acao === 'esquecer') return { acao, recusado: 'empate: esquecer vence' };
    }
    try {
      const agora = this.agora();
      let resultado;
      if (acao === 'lembrar') {
        if (this.#entrada(chave)) {
          resultado = 'ja_aderido';
        } else {
          this.#medir('transacao', () => this.sql.inserir.run(chave, agora, agora, this.sala, agora, AVISO_VERSAO));
          this.total++;
          // Já está nesta live: não ganha "olha quem voltou" agora, só na próxima
          this.cache.set(chave, { lives: 1, ultimaSala: this.sala, cumprimentado: true });
          resultado = 'aderiu';
        }
      } else {
        const r = this.#medir('transacao', () => this.sql.apagar.run(chave));
        if (Number(r.changes) > 0) this.total--;
        this.cache.set(chave, null);
        this.pendentes.delete(chave);
        if (this.degradada) this.log('memoria', 'o banco voltou a gravar: memória normal de novo');
        this.degradada = false;
        resultado = 'esqueceu';
      }
      this.ultimosComandos.set(chave, { t, msgId, acao });
      if (resultado === 'esqueceu') this.emit('esquecido', chave);
      return { acao, resultado, chave };
    } catch (e) {
      this.#falhou('gravar comando', e);
      return { acao, recusado: 'falha ao gravar' };
    }
  }

  /** Alguém com adesão apareceu na live (qualquer evento). Conta a live uma vez por sala. */
  registrarPresenca(idNum) {
    if (!idNum || !this.sala || this.degradada) return null;
    const chave = this.chaveDe(idNum);
    let entrada;
    try {
      entrada = this.#entrada(chave);
    } catch (e) {
      this.#falhou('consultar', e);
      return null;
    }
    if (!entrada) return null;
    if (entrada.ultimaSala !== this.sala) {
      entrada.lives++;
      entrada.ultimaSala = this.sala;
      entrada.cumprimentado = false;
    }
    this.pendentes.set(chave, this.agora());
    return { chave, entrada };
  }

  /**
   * Entrou na sala: devolve { chave, vezes } se é para dizer "olha quem voltou" (adesão,
   * a partir da 2ª live, uma vez por live), ou null.
   */
  aoEntrar(idNum) {
    const r = this.registrarPresenca(idNum);
    if (!r || r.entrada.cumprimentado || r.entrada.lives < 2) return null;
    r.entrada.cumprimentado = true;
    return { chave: r.chave, vezes: r.entrada.lives };
  }

  /** Grava o lote pendente (a cada 30 s e no encerramento), numa transação. */
  descarregar() {
    if (this.pendentes.size === 0 || this.degradada) return 0;
    const lote = [...this.pendentes];
    this.pendentes.clear();
    let gravados = 0;
    try {
      this.#medir('transacao', () => {
        this.db.exec('BEGIN');
        try {
          for (const [chave, quando] of lote) {
            const e = this.cache.get(chave);
            if (!e) continue; // esquecida depois de entrar no lote
            gravados += Number(this.sql.atualizar.run(quando, e.lives, e.ultimaSala, chave).changes);
          }
          this.db.exec('COMMIT');
        } catch (e) {
          this.db.exec('ROLLBACK');
          throw e;
        }
      });
    } catch (e) {
      this.#falhou('gravar lote', e);
    }
    return gravados;
  }

  /** Estado para o painel (sem chaves nem nada de quem quer que seja). */
  estado() {
    return {
      estado: this.degradada ? 'degradada' : 'ok',
      pessoas: this.total,
      pendentes: this.pendentes.size,
      liveConfirmada: !!this.sala,
      ...this.medidas,
    };
  }

  fechar() {
    this.descarregar();
    try {
      this.db.close();
    } catch {
      // já fechado
    }
    this.trava?.soltar?.();
  }
}
