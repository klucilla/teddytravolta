// Utilitário da memória de espectadores (para o operador):
//   npm run memoria -- estatisticas              números gerais (funciona com a live rodando)
//   npm run memoria -- esquecer --id <número>    apaga uma pessoa pelo id numérico do TikTok
//   npm run memoria -- apagar-tudo --confirmar   apaga a memória inteira
// "esquecer" e "apagar-tudo" só rodam com a live DESLIGADA (a trava da pasta garante): com o
// Teddy rodando, o certo é a pessoa mandar !esquecer no chat.
import fs from 'node:fs';
import path from 'node:path';
import { config } from './config.js';
import { abrirBanco, lerChaveSecreta, travarPasta } from './memoria.js';
import { createHmac } from 'node:crypto';

const dir = config.dadosDir;
const [comando, ...resto] = process.argv.slice(2);
const dia = (ms) => (ms ? new Date(Number(ms)).toLocaleDateString('pt-BR') : '—');

function sair(msg, codigo = 1) {
  console.log(msg);
  process.exit(codigo);
}

async function estatisticas() {
  if (!fs.existsSync(path.join(dir, 'memoria.sqlite'))) sair('Ainda não há memória gravada (nenhuma adesão).', 0);
  const db = await abrirBanco(dir, { somenteLeitura: true });
  const agora = Date.now();
  const r = db
    .prepare(
      `SELECT count(*) AS total,
              sum(lives = 1) AS uma, sum(lives BETWEEN 2 AND 4) AS duas_a_quatro,
              sum(lives BETWEEN 5 AND 9) AS cinco_a_nove, sum(lives >= 10) AS dez_ou_mais,
              sum(ultima_vez >= ?) AS ativas_30d, min(adesao_em) AS primeira_adesao
         FROM espectadores`
    )
    .get(agora - 30 * 24 * 60 * 60 * 1000);
  db.close();
  console.log(`Memória de espectadores (${dir})`);
  console.log(`  pessoas com adesão: ${r.total}`);
  console.log(`  apareceram nos últimos 30 dias: ${r.ativas_30d ?? 0}`);
  console.log(`  por número de lives: 1 → ${r.uma ?? 0} · 2-4 → ${r.duas_a_quatro ?? 0} · 5-9 → ${r.cinco_a_nove ?? 0} · 10+ → ${r.dez_ou_mais ?? 0}`);
  console.log(`  primeira adesão: ${dia(r.primeira_adesao)}`);
  console.log(`  retenção: quem some por ${config.memoria.retencaoDias} dias é apagado ao iniciar a live`);
}

async function comTrava(fazer) {
  if (!fs.existsSync(dir)) sair('Ainda não há memória gravada.', 0);
  const trava = travarPasta(dir);
  if (trava.ocupadaPor) sair(`O Teddy está rodando (PID ${trava.ocupadaPor}). Desligue a live antes, ou peça para a pessoa mandar !esquecer no chat.`);
  try {
    const db = await abrirBanco(dir);
    try {
      await fazer(db);
    } finally {
      db.close();
    }
  } finally {
    trava.soltar();
  }
}

async function esquecer() {
  const i = resto.indexOf('--id');
  const id = i >= 0 ? String(resto[i + 1] ?? '').trim() : '';
  if (!/^\d{1,25}$/.test(id)) sair('Uso: npm run memoria -- esquecer --id <id numérico do TikTok>');
  await comTrava((db) => {
    const chave = createHmac('sha256', lerChaveSecreta(dir)).update(id).digest('hex');
    const n = Number(db.prepare('DELETE FROM espectadores WHERE chave = ?').run(chave).changes);
    console.log(n ? 'Pronto: essa pessoa foi apagada da memória.' : 'Não havia ninguém com esse id na memória.');
  });
}

async function apagarTudo() {
  if (!resto.includes('--confirmar')) sair('Isto apaga a memória inteira, sem volta. Para confirmar: npm run memoria -- apagar-tudo --confirmar');
  await comTrava((db) => {
    const n = Number(db.prepare('DELETE FROM espectadores').run().changes);
    db.exec('VACUUM');
    console.log(`Pronto: ${n} pessoa(s) apagada(s). A memória está vazia.`);
  });
}

const acoes = { estatisticas, esquecer, 'apagar-tudo': apagarTudo };
const acao = acoes[comando];
if (!acao) sair('Uso: npm run memoria -- estatisticas | esquecer --id <número> | apagar-tudo --confirmar');
acao().catch((e) => sair(`Falhou: ${e.message}`));
