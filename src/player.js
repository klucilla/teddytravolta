// Reprodução de áudio no Windows.
// Preferência: ffplay (sem janela, confiável p/ MP3). Fallback: PowerShell MediaPlayer.
// Todo processo tem prazo: um player pendurado segurava a fila para sempre (o Teddy
// emudecia até o fim da live, e o ocioso e o desafio paravam junto, porque esperam a fila).
import { spawn } from 'node:child_process';
import { config, log } from './config.js';

let ffplayAvailable = null;
let falhasSeguidasFfplay = 0;
let tocando = null; // processo tocando agora (o encerramento precisa conseguir calar)
// Depois do stopPlayback() nada mais toca: o ffplay encerrado no Ctrl+C parecia "falha ao
// iniciar", o reserva do PowerShell abria e repetia a fala depois do programa fechado.
let encerrando = false;

// Saída com erro antes disto = o ffplay nem começou a tocar (arquivo inválido, dispositivo
// de áudio indisponível). Aí vale tentar o PowerShell sem risco de repetir a fala.
const FALHOU_AO_INICIAR_MS = 1500;
// Tantas falhas seguidas ao iniciar e o ffplay é deixado de lado de vez.
const FALHAS_PARA_DESISTIR = 3;

/**
 * Duração do áudio em segundos via ffprobe; null se não conseguiu ler o arquivo, undefined se estourou o prazo.
 * Usada para manter a cena de comemoração no ar enquanto o Teddy "fala".
 * @param {string} file
 * @param {(cmd: string, args: string[]) => any} [criarProcesso] só para testes
 */
export function audioDurationSeconds(file, criarProcesso = spawn) {
  return new Promise((resolve) => {
    const p = criarProcesso('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', file]);
    // Prazo estourado devolve undefined (não sei), não null (não consegui ler): um ffprobe
    // lento não pode fazer um arquivo de voz bom ser tratado como corrompido e apagado.
    let estourou = false;
    const watchdog = setTimeout(() => {
      estourou = true;
      p.kill();
    }, 5000);
    let out = '';
    p.stdout.on('data', (d) => (out += d));
    p.on('error', () => {
      clearTimeout(watchdog);
      resolve(null);
    });
    // 'close' e não 'exit': o processo pode terminar antes de o Node entregar o texto da
    // saída. Aí a duração vinha vazia e a fila apagava um áudio bom como se fosse corrompido.
    p.on('close', (code) => {
      clearTimeout(watchdog);
      if (estourou) return resolve(undefined);
      const dur = parseFloat(out.trim());
      resolve(code === 0 && Number.isFinite(dur) ? dur : null);
    });
  });
}

// `ffplay -version` também tem prazo: se ele travasse, a primeira fala da live esperaria
// para sempre, antes mesmo de qualquer watchdog de reprodução existir.
let ffprobeOk = null;

/**
 * O ffprobe existe e responde? Separa "não consegui medir porque o ffprobe não está
 * instalado" de "o ffprobe funciona e não leu este arquivo" (arquivo corrompido).
 */
export function ffprobeFunciona() {
  if (ffprobeOk !== null) return Promise.resolve(ffprobeOk);
  return new Promise((resolve) => {
    const p = spawn('ffprobe', ['-version'], { stdio: 'ignore' });
    const watchdog = setTimeout(() => p.kill(), 5000);
    const fim = (ok) => {
      clearTimeout(watchdog);
      ffprobeOk = ok;
      resolve(ok);
    };
    p.on('error', () => fim(false));
    p.on('exit', (code) => fim(code === 0));
  });
}

function checkFfplay() {
  return new Promise((resolve) => {
    const p = spawn('ffplay', ['-version'], { stdio: 'ignore', shell: false });
    const watchdog = setTimeout(() => {
      p.kill();
      resolve(false);
    }, 5000);
    p.on('error', () => {
      clearTimeout(watchdog);
      resolve(false);
    });
    p.on('exit', (code) => {
      clearTimeout(watchdog);
      resolve(code === 0);
    });
  });
}

/**
 * Roda um player e resolve com o resultado — inclusive quando estoura o prazo (aí ele é
 * encerrado). Só rejeita se o processo nem conseguiu ser criado.
 * @returns {Promise<{ ok: boolean, code: number|null, estourou: boolean, interrompido: boolean, ms: number }>}
 */
function tocarCom(cmd, args, opts, prazoMs, signal) {
  return new Promise((resolve, reject) => {
    const inicio = Date.now();
    const p = spawn(cmd, args, { stdio: 'ignore', ...opts });
    tocando = p;
    let estourou = false;
    let interrompido = false;
    const watchdog = setTimeout(() => {
      estourou = true;
      p.kill();
    }, prazoMs);
    // Interrupção pelo operador: encerra este processo; não é falha nem prazo estourado
    const aoAbortar = () => {
      interrompido = true;
      p.kill();
    };
    signal?.addEventListener('abort', aoAbortar, { once: true });
    if (signal?.aborted) aoAbortar(); // abortado entre o play() e o spawn: o evento já passou
    const fim = () => {
      clearTimeout(watchdog);
      signal?.removeEventListener('abort', aoAbortar);
      if (tocando === p) tocando = null;
    };
    p.on('error', (e) => {
      fim();
      reject(e);
    });
    p.on('exit', (code) => {
      fim();
      const ms = Date.now() - inicio;
      if (estourou) log('player', `${cmd} passou de ${Math.round(prazoMs / 1000)}s e foi encerrado`);
      else if (code && !interrompido) log('player', `${cmd} saiu com código ${code}`);
      resolve({ ok: !estourou && !interrompido && code === 0, code, estourou, interrompido, ms });
    });
  });
}

function playWithFfplay(file, prazoMs, signal) {
  return tocarCom('ffplay', ['-nodisp', '-autoexit', '-loglevel', 'quiet', file], {}, prazoMs, signal);
}

// Fallback nativo: WPF MediaPlayer via PowerShell (suporta MP3, sem janela).
// O caminho vai por variável de ambiente, não colado no script: o PowerShell trata as aspas
// tipográficas (’ ‘) como aspas simples, e um caminho com "D’Ávila" quebrava o comando.
// Se o arquivo não abrir em 5s (MP3 corrompido, Windows N sem Media Feature Pack), desiste
// em vez de ficar esperando a duração para sempre.
function playWithPowerShell(file, prazoMs, signal) {
  const script = `
    Add-Type -AssemblyName PresentationCore;
    $p = New-Object System.Windows.Media.MediaPlayer;
    $p.Open([Uri]::new($env:TEDDY_AUDIO_FILE));
    $n = 0;
    while (-not $p.NaturalDuration.HasTimeSpan) { Start-Sleep -Milliseconds 100; $n++; if ($n -ge 50) { $p.Close(); exit 1 } };
    $p.Play();
    Start-Sleep -Milliseconds ($p.NaturalDuration.TimeSpan.TotalMilliseconds + 300);
    $p.Close();
  `;
  return tocarCom(
    'powershell',
    ['-NoProfile', '-NonInteractive', '-Command', script],
    { env: { ...process.env, TEDDY_AUDIO_FILE: file } },
    prazoMs + 6000, // + o tempo de abrir o PowerShell e carregar o arquivo
    signal
  );
}

/**
 * Depois que o ffplay termina: vale tentar o PowerShell? Só quando ele saiu com erro logo
 * no início (nada foi tocado). Se tocou parte e falhou, ou estourou o prazo, tentar de novo
 * repetiria a fala no ar.
 */
export function deveTentarReserva(r) {
  return !r.ok && !r.estourou && r.ms < FALHOU_AO_INICIAR_MS;
}

/**
 * O ffplay sai com código 0 até quando não toca nada (arquivo corrompido: 0,1s e "sucesso").
 * Se ele terminou em menos da metade da duração esperada, não tocou de verdade.
 */
export function terminouCedoDemais(r, esperadoSeg) {
  return r.ok && esperadoSeg >= 1 && r.ms < esperadoSeg * 500;
}

/**
 * Toca o arquivo de áudio e só resolve quando terminar (essencial p/ fila).
 * `maxSeconds`: prazo máximo (a fila passa a duração medida + folga); sem ele, 2 minutos.
 * `esperadoSeg`: duração medida do áudio, quando conhecida (detecta o "tocou" falso).
 * `signal`: interrompe (painel). Interrompido não aciona o reserva nem conta como falha.
 * Nunca rejeita: devolve se o áudio tocou de fato. Antes uma falha do ffplay contava como
 * sucesso — o Teddy ficava mudo e o sistema seguia como se tivesse falado.
 * @param {string} file
 * @param {{ maxSeconds?: number, esperadoSeg?: number, signal?: AbortSignal }} [opcoes]
 * @returns {Promise<{ ok: boolean, via: string, motivo?: string }>}
 */
export async function play(file, { maxSeconds = 120, esperadoSeg = 0, signal } = {}) {
  const INTERROMPIDO = { ok: false, via: 'nenhum', motivo: 'interrompido' };
  if (encerrando) return { ok: false, via: 'nenhum', motivo: 'encerrando' };
  if (signal?.aborted) return INTERROMPIDO;
  if (config.audioMudo) {
    // Ensaio sem som: segura o tempo da fala (o overlay e as cenas seguem o ritmo real)
    await new Promise((resolve) => {
      const t = setTimeout(resolve, Math.min(esperadoSeg || 2, maxSeconds) * 1000);
      signal?.addEventListener('abort', () => {
        clearTimeout(t);
        resolve(undefined);
      }, { once: true });
    });
    return signal?.aborted ? INTERROMPIDO : { ok: true, via: 'mudo' };
  }
  const prazoMs = Math.max(1, maxSeconds) * 1000;
  if (ffplayAvailable === null) {
    ffplayAvailable = await checkFfplay();
    log('player', ffplayAvailable ? 'usando ffplay' : 'ffplay não encontrado, usando PowerShell MediaPlayer');
  }
  if (ffplayAvailable) {
    let r = null;
    try {
      r = await playWithFfplay(file, prazoMs, signal);
    } catch (e) {
      log('player', `ffplay não pôde ser iniciado (${e.message}); passando a usar o PowerShell`);
      ffplayAvailable = false;
    }
    if (r && terminouCedoDemais(r, esperadoSeg)) {
      log('player', `ffplay terminou em ${(r.ms / 1000).toFixed(1)}s um áudio de ${esperadoSeg.toFixed(1)}s: não tocou`);
      r = { ...r, ok: false };
    }
    if (r) {
      if (r.ok) {
        falhasSeguidasFfplay = 0;
        return { ok: true, via: 'ffplay' };
      }
      // Interrompido pelo operador: nem reserva, nem falha do ffplay
      if (r.interrompido || signal?.aborted) return { ...INTERROMPIDO, via: 'ffplay' };
      // Encerrado no Ctrl+C: não é falha do ffplay e não conta para deixá-lo de lado
      if (encerrando) return { ok: false, via: 'nenhum', motivo: 'encerrando' };
      if (!deveTentarReserva(r)) {
        return { ok: false, via: 'ffplay', motivo: r.estourou ? 'prazo estourado' : `saiu com código ${r.code}` };
      }
      if (++falhasSeguidasFfplay >= FALHAS_PARA_DESISTIR) {
        log('player', `ffplay falhou ${falhasSeguidasFfplay} vezes seguidas ao iniciar; passando a usar o PowerShell`);
        ffplayAvailable = false;
      } else {
        log('player', 'ffplay falhou ao iniciar; tentando o PowerShell');
      }
    }
  }
  if (encerrando) return { ok: false, via: 'nenhum', motivo: 'encerrando' };
  if (signal?.aborted) return INTERROMPIDO;
  try {
    const r = await playWithPowerShell(file, prazoMs, signal);
    if (r.ok) return { ok: true, via: 'powershell' };
    if (r.interrompido) return { ...INTERROMPIDO, via: 'powershell' };
    return { ok: false, via: 'powershell', motivo: r.estourou ? 'prazo estourado' : `saiu com código ${r.code}` };
  } catch (e) {
    return { ok: false, via: 'powershell', motivo: e.message };
  }
}

/** Interrompe o áudio em andamento (usado no encerramento). */
export function stopPlayback() {
  encerrando = true;
  if (tocando) tocando.kill();
}
