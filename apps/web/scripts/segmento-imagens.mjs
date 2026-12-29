// Gera as imagens e a ficha das páginas por tipo de negócio, em
// public/assets/segmentos/: foto de abertura (webp), prévia de link (1200×630)
// e a ficha de retirada em PDF. Roda à mão quando algo muda (não faz parte do
// build), e o resultado é versionado:
//
//   CHROME="/caminho/do/chrome" node scripts/segmento-imagens.mjs <pasta-das-fotos>
//
// As fotos de origem (1600×896, geradas no Leonardo) não ficam no repositório.
// Mudou uma imagem? Troque o `v1` do nome: /assets/ tem cache de um ano.
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import sharp from 'sharp';

const origem = process.argv[2];
const chrome = process.env.CHROME;
if (!origem || !chrome) throw new Error('uso: CHROME=... node scripts/segmento-imagens.mjs <pasta-das-fotos>');
const web = join(dirname(fileURLToPath(import.meta.url)), '..');
const saida = join(web, 'public/assets/segmentos');
mkdirSync(saida, { recursive: true });
const tmp = mkdtempSync(join(tmpdir(), 'segmento-'));

const FOTOS = {
  // `esquerda`: início do corte 4:3; `borrar`: rótulos inventados pela IA.
  almoxarifado: { esquerda: 400, titulo: 'Saiba quem levou e o que falta voltar', nome: 'Almoxarifado e ferramentas' },
  oficina: { esquerda: 250, titulo: 'Saiba se tem a peça antes de desmontar', nome: 'Oficina e autopeças' },
  roupas: { esquerda: 160, titulo: 'Tem no 38? Responda na hora', nome: 'Roupas e calçados' },
  salao: { esquerda: 380, titulo: 'Veja o que vence e o que acaba primeiro', nome: 'Salão e cosméticos', borrar: [{ left: 0, top: 0, width: 352, height: 896 }, { left: 425, top: 455, width: 80, height: 40 }] },
};

const fonte = readFileSync(join(web, 'public/assets/fonts/plus-jakarta-sans-800-latin.woff2')).toString('base64');
const icone = readFileSync(join(web, 'public/icon.svg')).toString('base64');
const navegador = (...args) => execFileSync(chrome, ['--headless', '--disable-gpu', '--hide-scrollbars', `--user-data-dir=${join(tmp, 'perfil')}`, ...args], { stdio: 'ignore' });
const pagina = (nome, html) => {
  const arquivo = join(tmp, nome);
  writeFileSync(arquivo, html);
  return pathToFileURL(arquivo).href;
};

for (const [chave, foto] of Object.entries(FOTOS)) {
  let base = readFileSync(join(origem, `${chave}.jpg`));
  for (const area of foto.borrar ?? []) {
    const trecho = await sharp(base).extract(area).blur(7).toBuffer();
    base = await sharp(base).composite([{ input: trecho, left: area.left, top: area.top }]).png().toBuffer();
  }
  // As fotos saem escuras do gerador; o fundo da página é claro.
  const corte = await sharp(base).extract({ left: foto.esquerda, top: 0, width: 1194, height: 896 }).modulate({ brightness: 1.1 }).png().toBuffer();
  for (const largura of [640, 1120]) {
    await sharp(corte).resize(largura, (largura * 3) / 4).webp({ quality: 76 }).toFile(join(saida, `${chave}-v1-${largura}.webp`));
  }
  const uri = `data:image/jpeg;base64,${(await sharp(corte).resize(900).jpeg({ quality: 88 }).toBuffer()).toString('base64')}`;
  const og = pagina(`${chave}.html`, `<!doctype html><meta charset="utf-8"><style>
    @font-face{font-family:J;font-weight:800;src:url(data:font/woff2;base64,${fonte})}
    *{margin:0;box-sizing:border-box}body{width:1200px;height:630px;display:flex;background:#eef4fa;font-family:J;color:#0f1d2c}
    div{width:620px;padding:56px 48px 56px 64px;display:flex;flex-direction:column}
    header{display:flex;align-items:center;gap:14px;font-size:28px}header img{width:46px;border-radius:11px}
    h1{margin:auto 0;font-size:62px;line-height:1.08;letter-spacing:-.03em}
    p{font-size:26px;color:#1c679d}
    main{flex:1;background:url(${uri}) center/cover}</style>
    <div><header><img src="data:image/svg+xml;base64,${icone}">Estoque Simples</header><h1>${foto.titulo}</h1><p>${foto.nome}</p></div><main></main>`);
  navegador('--window-size=1200,630', `--screenshot=${join(tmp, `${chave}.png`)}`, og);
  await sharp(join(tmp, `${chave}.png`)).resize(1200, 630).jpeg({ quality: 84 }).toFile(join(saida, `og-${chave}-v1.jpg`));
}

const linhas = (total, colunas) => Array.from({ length: total }, () => `<tr>${'<td></td>'.repeat(colunas)}</tr>`).join('');
const ficha = pagina('ficha.html', `<!doctype html><html lang="pt-BR"><meta charset="utf-8"><title>Ficha de retirada e cautela de ferramentas</title><style>
  @page{size:A4 landscape;margin:11mm}*{box-sizing:border-box}body{margin:0;font:10.5pt Arial,sans-serif;color:#111}
  h1{margin:0 0 3mm;font-size:17pt}.topo{display:flex;gap:8mm;margin-bottom:4mm}.topo span{flex:1;border-bottom:1px solid #555;padding-bottom:1mm}
  table{width:100%;border-collapse:collapse;table-layout:fixed}th,td{border:1px solid #777}th{background:#e8eff6;padding:2mm;font-size:9pt;text-align:left;vertical-align:bottom}
  td{height:9.4mm}p{margin:3mm 0 0;font-size:8.5pt;color:#333}</style>
  <h1>Ficha de retirada e cautela de ferramentas</h1>
  <div class="topo"><span>Empresa ou obra:</span><span>Responsável pelo almoxarifado:</span><span>Mês:</span></div>
  <table><colgroup><col style="width:8%"><col style="width:23%"><col style="width:6%"><col style="width:15%"><col style="width:16%"><col style="width:9%"><col style="width:9%"><col style="width:14%"></colgroup>
  <tr><th>Data</th><th>Item (com número)</th><th>Qtd.</th><th>Quem retirou</th><th>Assinatura</th><th>Devolver até</th><th>Devolvido em</th><th>Devolvido: qtd. e estado</th></tr>${linhas(13, 8)}</table>
  <p>Consumo (não volta): deixe as colunas de devolução com um traço. Voltou só uma parte: anote a quantidade e mantenha a linha em aberto.</p>
  <p>Controle interno. Não substitui a ficha de EPI nem é modelo jurídico. Modelo gratuito do Estoque Simples: estoquesimples.com.br</p></html>`);
navegador('--no-pdf-header-footer', `--print-to-pdf=${join(saida, 'ficha-retirada-ferramentas-v1.pdf')}`, ficha);
rmSync(tmp, { recursive: true, force: true });
