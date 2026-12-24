// Recorta os destaques de uma gravação da live:
//   npm run cortes -- "C:\Videos\2026-12-20 21-00-00.mp4"
//   opções: --destaques <arquivo.jsonl>  --antes <s> (15)  --depois <s> (12)  --saida <pasta>
// Sem --destaques, procura em DADOS_DIR/cortes os destaques da gravação que começou mais
// perto da criação do arquivo. Os clipes saem numa pasta ao lado da gravação, com um
// legendas.txt (título + hashtags sugeridos). Nada é postado: a postagem é manual.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { audioDurationSeconds } from './player.js';
import {
  escolherGravacao,
  janelasDeCorte,
  legendaDoCorte,
  lerDestaques,
  nomeDoCorte,
  pastaDeDestaques,
} from './cortes.js';

const args = process.argv.slice(2);
const opcao = (nome, padrao) => {
  const i = args.indexOf(`--${nome}`);
  return i >= 0 ? args[i + 1] : padrao;
};
const valores = new Set(['--destaques', '--antes', '--depois', '--saida'].flatMap((o) => [o, opcao(o.slice(2))]));
const gravacao = args.find((a) => !valores.has(a));

function sair(msg, codigo = 1) {
  console.log(msg);
  process.exit(codigo);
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

async function destaquesDaGravacao(inicioArquivoMs) {
  const arquivo = opcao('destaques');
  if (arquivo) return escolherGravacao(await lerDestaques(arquivo), inicioArquivoMs);
  const pasta = pastaDeDestaques();
  if (!fs.existsSync(pasta)) return [];
  const todos = [];
  for (const nome of fs.readdirSync(pasta).filter((n) => /^destaques-.*\.jsonl$/.test(n))) {
    todos.push(...(await lerDestaques(path.join(pasta, nome))));
  }
  return escolherGravacao(todos, inicioArquivoMs);
}

async function principal() {
  if (!gravacao) sair('Uso: npm run cortes -- <gravação.mp4> [--destaques arquivo.jsonl] [--antes 15] [--depois 12] [--saida pasta]');
  if (!fs.existsSync(gravacao)) sair(`Não achei a gravação: ${gravacao}`);
  const stat = fs.statSync(gravacao);
  const inicioArquivo = stat.birthtimeMs || stat.mtimeMs;
  const destaques = await destaquesDaGravacao(inicioArquivo);
  if (destaques.length === 0) sair('Nenhum destaque encontrado para esta gravação (o CORTES_ENABLED estava ligado e o OBS gravando?).', 0);

  const duracao = await audioDurationSeconds(gravacao);
  const janelas = janelasDeCorte(destaques, {
    antesMs: Number(opcao('antes', 15)) * 1000,
    depoisMs: Number(opcao('depois', 12)) * 1000,
    duracaoMs: duracao ? duracao * 1000 : Infinity,
  });
  if (janelas.length === 0) sair('Os destaques encontrados ficam depois do fim deste arquivo (é outra gravação?).', 0);

  const saida = opcao('saida', path.join(path.dirname(gravacao), `cortes-${path.parse(gravacao).name}`));
  fs.mkdirSync(saida, { recursive: true });
  console.log(`${janelas.length} corte(s) de ${destaques.length} destaque(s) → ${saida}`);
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
