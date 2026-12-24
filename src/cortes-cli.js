// Recorta os destaques de uma gravação da live:
//   npm run cortes -- "C:\Videos\2026-12-20 21-00-00.mp4"
//   opções: --destaques <arquivo.jsonl>  --antes <s> (15)  --depois <s> (12)  --saida <pasta>
// Sem --destaques, procura em DADOS_DIR/cortes os destaques da gravação que começou mais
// perto do início do vídeo. Os clipes saem numa pasta ao lado da gravação, com um
// legendas.txt (título + hashtags sugeridos). Nada é postado: a postagem é manual.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { audioDurationSeconds } from './player.js';
import {
  destaquesDoVideo,
  explicarDeFora,
  janelasDeCorte,
  legendaDoCorte,
  lerDestaques,
  nomeDoCorte,
  pastaDeDestaques,
} from './cortes.js';

const USO = 'Uso: npm run cortes -- <gravação.mp4> [--destaques arquivo.jsonl] [--antes 15] [--depois 12] [--saida pasta]';

/** @returns {never} */
function sair(msg, codigo = 1) {
  console.log(msg);
  process.exit(codigo);
}

// Opção desconhecida, sem valor ou com número inválido é recusada: antes "--antes abc" virava
// NaN e todo corte falhava com um erro do ffmpeg.
function lerOpcoes() {
  try {
    const { values, positionals } = parseArgs({
      allowPositionals: true,
      options: {
        destaques: { type: 'string' },
        antes: { type: 'string', default: '15' },
        depois: { type: 'string', default: '12' },
        saida: { type: 'string' },
      },
    });
    const segundos = (nome) => {
      const n = Number(values[nome]);
      if (!values[nome].trim() || !Number.isFinite(n) || n < 0) throw new Error(`--${nome} precisa ser um número de segundos`);
      return n;
    };
    const antes = segundos('antes');
    const depois = segundos('depois');
    if (antes + depois === 0) throw new Error('--antes e --depois não podem ser os dois zero');
    return { gravacao: positionals[0], destaques: values.destaques, saida: values.saida, antes, depois };
  } catch (e) {
    return sair(`Opção inválida: ${e.message}\n${USO}`);
  }
}

function ffmpeg(argumentos) {
  return new Promise((resolve) => {
    const p = spawn('ffmpeg', argumentos, { stdio: ['ignore', 'ignore', 'pipe'] });
    let erro = '';
    p.stderr.on('data', (d) => (erro = (erro + d).slice(-2000)));
    p.on('error', (e) => resolve({ ok: false, erro: e.message }));
    p.on('close', (code) => resolve({ ok: code === 0, erro }));
  });
}

// Todos os destaques candidatos: o arquivo indicado, ou os de todas as lives guardadas.
async function lerCandidatos(indicado) {
  let arquivos = [indicado];
  if (!indicado) {
    const pasta = pastaDeDestaques();
    const nomes = fs.existsSync(pasta) ? fs.readdirSync(pasta) : [];
    arquivos = nomes.filter((n) => /^destaques-.*\.jsonl$/.test(n)).map((n) => path.join(pasta, n));
  }
  const destaques = [];
  let estragadas = 0;
  for (const arquivo of arquivos) destaques.push(...(await lerDestaques(arquivo, () => estragadas++)));
  return { destaques, estragadas };
}

async function principal() {
  const opcoes = lerOpcoes();
  const { gravacao } = opcoes;
  if (!gravacao) sair(USO);
  if (!fs.existsSync(gravacao)) sair(`Não achei a gravação: ${gravacao}`);
  if (opcoes.destaques && !fs.existsSync(opcoes.destaques)) sair(`Não achei o arquivo de destaques: ${opcoes.destaques}`);

  const duracaoMs = ((await audioDurationSeconds(gravacao)) || 0) * 1000 || Infinity;
  const { destaques: candidatos, estragadas } = await lerCandidatos(opcoes.destaques);
  const { destaques, outras, foraDoTrecho } = destaquesDoVideo(
    candidatos,
    fs.statSync(gravacao),
    Number.isFinite(duracaoMs) ? duracaoMs : null,
    { arquivoIndicado: !!opcoes.destaques }
  );
  const deFora = explicarDeFora({
    outras,
    foraDoTrecho: foraDoTrecho + destaques.filter((d) => d.offsetMs > duracaoMs).length,
    estragadas,
  });
  if (deFora.length > 0) {
    console.log(deFora.join('\n'));
    if (!opcoes.destaques && outras.length > 0) console.log('  Se algum deles é deste vídeo, indique o arquivo de destaques com --destaques.');
  }
  if (destaques.length === 0) sair('Nenhum destaque encontrado para esta gravação (o CORTES_ENABLED estava ligado e o OBS gravando?).', 0);

  const janelas = janelasDeCorte(destaques, { antesMs: opcoes.antes * 1000, depoisMs: opcoes.depois * 1000, duracaoMs });
  if (janelas.length === 0) sair('Os destaques encontrados ficam depois do fim deste arquivo (é outra gravação?).', 0);

  const saida = opcoes.saida || path.join(path.dirname(gravacao), `cortes-${path.parse(gravacao).name}`);
  fs.mkdirSync(saida, { recursive: true });
  const usados = janelas.reduce((n, j) => n + j.rotulos.length, 0);
  console.log(`${janelas.length} corte(s) de ${usados} destaque(s) → ${saida}`);
  const legendas = [];
  for (let i = 0; i < janelas.length; i++) {
    const j = janelas[i];
    const nome = nomeDoCorte(i + 1, j.rotulos[0]);
    // Recodifica (corte exato no segundo, não no keyframe mais próximo); o vídeo da live já
    // é vertical 9:16, então não há reenquadramento
    const r = await ffmpeg([
      '-y', '-loglevel', 'error',
      '-ss', (j.inicioMs / 1000).toFixed(3),
      '-i', gravacao,
      '-t', ((j.fimMs - j.inicioMs) / 1000).toFixed(3),
      '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20',
      '-c:a', 'aac', '-b:a', '160k',
      '-movflags', '+faststart',
      path.join(saida, nome),
    ]);
    const seg = Math.round(j.inicioMs / 1000);
    const quando = `${Math.floor(seg / 60)}min${String(seg % 60).padStart(2, '0')}s`;
    if (!r.ok) {
      console.log(`  ✖ ${nome} (a partir de ${quando}): ffmpeg falhou ${r.erro ? `— ${r.erro.trim().split('\n').pop()}` : ''}`);
      continue;
    }
    console.log(`  ✔ ${nome} (a partir de ${quando}, ${Math.round((j.fimMs - j.inicioMs) / 1000)}s): ${j.rotulos.join(' + ')}`);
    legendas.push(`${nome}\n${legendaDoCorte(j.tipos)}\n`);
  }
  fs.writeFileSync(path.join(saida, 'legendas.txt'), legendas.join('\n'));
  console.log('Legendas sugeridas em legendas.txt — revise antes de postar (a postagem é manual).');
}

principal().catch((e) => sair(`Falhou: ${e.message}`));
