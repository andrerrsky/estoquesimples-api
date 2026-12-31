import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { extname, join, relative, sep } from 'node:path';
import { brotliCompressSync, gzipSync } from 'node:zlib';

import { resolveAppDist } from './app-dist.js';
import { BlogPages, isBlogPagePath } from '../../modules/blog/blog-pages.js';
import { SEGMENT_PAGES } from '../../modules/blog/segment-pages.js';
import { INDEXNOW_KEY } from '../../modules/blog/indexnow.js';
import { AnalyticsEventName } from '../../modules/analytics/analytics.events.js';
import { trackServerEvent } from '../../modules/analytics/analytics.service.js';
import { isPublicAppPage, privateAppHtml, PUBLIC_APP_PATHS, publicPageHtml } from '../../modules/blog/public-pages.js';
import { ErrorCode } from './errors.js';

/**
 * Entrega a aplicação web (apps/web) nos hosts públicos do produto.
 *
 * A mesma instância atende dois endereços: `api.…` (API, painel, docs) e o
 * domínio do produto (`estoquesimples.com.br`). Neste último só existem a
 * interface e `/v1` — a web chama a API na própria origem, sem CORS e com o
 * cookie de sessão `SameSite=Strict`. Painel, documentação e métricas não
 * respondem por este host.
 *
 * O roteamento é por `Host`, num gancho anterior às rotas: assim `/` pode
 * ser a página inicial aqui e a identificação da API lá, sem conflito.
 */

// Google Analytics (gtag.js): só carrega com o consentimento da pessoa
// (apps/web/src/lib/ga.ts), mas os domínios precisam estar liberados aqui.
const GA_SCRIPT = 'https://www.googletagmanager.com';
// Com o aceite do aviso atual (ad_storage/ad_user_data), o gtag também avisa
// o Google Ads de que o clique virou cadastro: essas chamadas vão para
// google.com, doubleclick e googleadservices. Sem eles na CSP, o navegador
// bloqueia e a conversão nunca chega (lista da documentação do Google para
// GA4 + Google Ads).
const GA_BEACONS = [
  'https://*.google-analytics.com',
  'https://*.analytics.google.com',
  'https://analytics.google.com',
  'https://*.googletagmanager.com',
  'https://*.g.doubleclick.net',
  'https://www.google.com',
  'https://www.google.com.br',
  'https://www.googleadservices.com',
].join(' ');

// "Continuar com o Google" (Google Identity Services): script, folha de
// estilo, botão (iframe) e One Tap vêm de accounts.google.com.
const GOOGLE_SIGN_IN = 'https://accounts.google.com';

const CSP = [
  "default-src 'self'",
  `script-src 'self' ${GA_SCRIPT} ${GOOGLE_SIGN_IN}`,
  `style-src 'self' 'unsafe-inline' ${GOOGLE_SIGN_IN}`,
  `img-src 'self' data: blob: ${GA_BEACONS}`,
  "font-src 'self'",
  `connect-src 'self' ${GA_BEACONS} ${GOOGLE_SIGN_IN}`,
  `frame-src ${GOOGLE_SIGN_IN}`,
  "frame-ancestors 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "object-src 'none'",
].join('; ');

const CONTENT_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
  '.woff2': 'font/woff2',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.vtt': 'text/vtt; charset=utf-8',
  // Planilha de controle de estoque oferecida em /planilha-de-controle-de-estoque.
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  // Modelos das páginas por tipo de negócio.
  '.csv': 'text/csv; charset=utf-8',
  '.pdf': 'application/pdf',
};

/** A planilha gratuita, cujo download é contado (ver o evento planilha.downloaded). */
const PLANILHA_PATH = '/assets/planilha/planilha-controle-de-estoque.xlsx';
/** Modelos (CSV e PDF) das páginas por tipo de negócio, contados do mesmo jeito (`modelo.downloaded`). */
const SEGMENT_MODEL = /^\/assets\/segmentos\/([a-z0-9-]+\.(?:csv|pdf))$/;

/**
 * Só o host de quem mandou, nunca a URL inteira: basta para separar o
 * tráfego da nossa página do de um link copiado para outro site, e não
 * guarda caminho nem parâmetros de busca de ninguém.
 */
function hostOfReferer(referer: string | undefined): string {
  if (!referer) return 'direto';
  try {
    return new URL(referer).host;
  } catch {
    return 'desconhecido';
  }
}

const COMPRESSIBLE = new Set(['.html', '.js', '.mjs', '.css', '.json', '.webmanifest', '.svg', '.txt', '.xml', '.vtt']);

/**
 * Interpreta o cabeçalho `Range` de um arquivo com `size` bytes. Aceita uma
 * faixa só (`bytes=início-fim`, `bytes=início-` ou `bytes=-sufixo`), que é o
 * que os players de vídeo pedem. `null` = sem faixa válida, entregar inteiro;
 * `'unsatisfiable'` = faixa fora do arquivo (416).
 */
export function byteRange(header: string | undefined, size: number): { start: number; end: number } | 'unsatisfiable' | null {
  const match = /^bytes=(\d*)-(\d*)$/.exec((header ?? '').trim());
  if (!match || (!match[1] && !match[2])) return null;
  if (!match[1]) {
    const suffix = Number(match[2]);
    if (suffix === 0) return 'unsatisfiable';
    return { start: Math.max(0, size - suffix), end: size - 1 };
  }
  const start = Number(match[1]);
  const end = match[2] ? Math.min(Number(match[2]), size - 1) : size - 1;
  if (start >= size || start > end) return 'unsatisfiable';
  return { start, end };
}

interface StaticFile {
  contentType: string;
  cacheControl: string;
  /** ETag fraca (vale para as três codificações): `no-cache` vira 304 em vez de baixar de novo. */
  etag: string;
  raw: Buffer;
  gzip: Buffer | null;
  brotli: Buffer | null;
}

/**
 * Arquivos do Vite têm hash no nome e podem ficar imutáveis. HTML é sempre
 * revalidado (é o que muda a cada deploy). O resto de `public/` (ícones,
 * manifest, robots, legendas) não tem hash mas muda raramente: uma hora de
 * cache poupa uma revalidação por navegação sem segurar uma troca por muito
 * tempo.
 */
function cacheControlFor(urlPath: string, extension: string): string {
  if (urlPath.startsWith('/assets/')) return 'public, max-age=31536000, immutable';
  if (extension === '.html') return 'no-cache';
  return 'public, max-age=3600, must-revalidate';
}

/** ETag fraca a partir do conteúdo; a mesma para o arquivo cru, gzip e brotli. */
export function etagFor(raw: Buffer): string {
  return `W/"${createHash('sha1').update(raw).digest('base64url').slice(0, 20)}"`;
}

/** Carrega o build inteiro em memória: são poucos arquivos e não mudam até o próximo deploy. */
function loadFiles(distDir: string): Map<string, StaticFile> {
  const files = new Map<string, StaticFile>();
  const walk = (dir: string): void => {
    for (const entry of readdirSync(dir)) {
      const absolute = join(dir, entry);
      if (statSync(absolute).isDirectory()) {
        walk(absolute);
        continue;
      }
      const extension = extname(entry).toLowerCase();
      const urlPath = `/${relative(distDir, absolute).split(sep).join('/')}`;
      const raw = readFileSync(absolute);
      const compress = COMPRESSIBLE.has(extension) && raw.length > 1024;
      files.set(urlPath, {
        contentType: CONTENT_TYPES[extension] ?? 'application/octet-stream',
        cacheControl: cacheControlFor(urlPath, extension),
        etag: etagFor(raw),
        raw,
        gzip: compress ? gzipSync(raw, { level: 9 }) : null,
        brotli: compress ? brotliCompressSync(raw) : null,
      });
    }
  };
  walk(distDir);
  return files;
}

const PLACEHOLDER = Buffer.from(
  `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><title>Estoque Simples</title>
<style>body{font-family:system-ui,sans-serif;background:#F4F7FA;color:#1A2330;display:grid;place-items:center;height:100vh;margin:0}
main{background:#fff;border:1px solid #E3E8EE;border-radius:14px;padding:32px;max-width:480px}</style></head>
<body><main><h1 style="font-size:20px;margin:0 0 8px">Estoque Simples</h1>
<p style="color:#5C6B7A;margin:0">A aplicação web ainda não foi compilada nesta instância. Rode <code>npm run build</code> na raiz do repositório e reinicie.</p></main></body></html>`,
);

/** Arquivos de tela gerados pelo build: `/assets/<Nome>-<hash>.js`. */
/**
 * Rotas que a aplicação React conhece (apps/web/src/App.tsx). Qualquer outro
 * caminho recebe 404 de verdade (com a tela de "não encontrado" da SPA): uma
 * resposta 200 para endereço inventado vira "soft 404" no Google. O teste
 * `tests/web/spa-routes.test.ts` confere esta lista contra o roteador.
 */
const SPA_EXACT = new Set([
  '/entrar', '/entrar/app', '/criar-conta', '/comece', '/black-friday', '/boas-vindas', '/esqueci-a-senha',
  '/redefinir-senha', '/confirmar-email', '/termos', '/privacidade', '/ajuda', '/plataformas', '/blog',
]);
export function isSpaRoute(path: string): boolean {
  if (SPA_EXACT.has(path)) return true;
  if (path === '/app' || path.startsWith('/app/')) return true;
  if (/^\/convite\/[^/]+$/.test(path) || /^\/blog\/[a-z0-9-]+$/.test(path)) return true;
  // Entrada personalizada da empresa: `/<identificador>/entrar`.
  return /^\/[a-z0-9][a-z0-9-]{0,62}\/entrar$/.test(path);
}

const STALE_SCRIPT = /^\/assets\/[A-Za-z0-9_.-]+\.js$/;

/**
 * Recarrega a página no máximo uma vez a cada 30 s (a mesma trava de
 * `apps/web/src/lib/chunks.ts`, pela mesma chave): se o arquivo faltar por
 * outro motivo, a aplicação mostra a tela de erro em vez de entrar em laço.
 */
const RELOAD_MODULE =
  "try{var k='es_web_reloaded_at',t=Number(sessionStorage.getItem(k)||0);" +
  "if(Date.now()-t>30000){sessionStorage.setItem(k,String(Date.now()));location.reload()}}catch(e){}\n" +
  'export {};\n';

function hostOf(request: FastifyRequest): string {
  const header = request.headers.host ?? '';
  return header.split(':')[0]?.toLowerCase() ?? '';
}

export function isWebAppHost(app: FastifyInstance, request: FastifyRequest): boolean {
  return app.services.env.WEB_APP_HOSTS.includes(hostOf(request));
}

export async function registerWebApp(app: FastifyInstance): Promise<void> {
  const hosts = new Set(app.services.env.WEB_APP_HOSTS);
  if (hosts.size === 0) return;
  const secure = app.services.env.NODE_ENV === 'production' || app.services.env.NODE_ENV === 'staging';

  const distDir = resolveAppDist('web');
  const files = distDir ? loadFiles(distDir) : new Map<string, StaticFile>();
  if (!distDir) {
    app.log.warn('aplicação web sem build em apps/web/dist; servindo página de aviso');
  }
  const index: StaticFile = files.get('/index.html') ?? {
    contentType: 'text/html; charset=utf-8',
    cacheControl: 'no-store',
    etag: etagFor(PLACEHOLDER),
    raw: PLACEHOLDER,
    gzip: null,
    brotli: null,
  };
  // A página inicial sai do build já renderizada (apps/web/scripts/prerender.mjs):
  // buscadores e prévias de link leem o conteúdo sem JavaScript. Sem o
  // arquivo, `/` cai no index como qualquer outra rota.
  const landing = files.get('/landing.html') ?? index;
  files.delete('/landing.html');
  // Página de exibição do vídeo (apps/web/scripts/prerender.mjs): HTML
  // estático, entregue em `/video`. O endereço sem `.html` é o canônico do
  // JSON-LD, então o arquivo sai do mapa para não existir em dois lugares.
  const videoPage = files.get('/video.html') ?? null;
  files.delete('/video.html');
  // Página da planilha gratuita, pelo mesmo caminho da /video.
  const planilhaPage = files.get('/planilha.html') ?? null;
  files.delete('/planilha.html');
  // Páginas por tipo de negócio: uma por segmento, também prontas do build.
  const segmentPages = new Map<string, StaticFile>();
  for (const { path } of SEGMENT_PAGES) {
    const file = files.get(`/segmentos${path}.html`);
    if (!file) continue;
    segmentPages.set(path, file);
    files.delete(`/segmentos${path}.html`);
  }
  // Blog, sitemap e feed: HTML/XML montados pela API a cada pedido (ver
  // modules/blog/blog-pages.ts), a partir do index.html do build.
  const blogPages = new BlogPages(app.services);
  const indexTemplate = index.raw.toString('utf8');
  // Tela de "não encontrado" do blog: o index sem o canonical da página
  // inicial e com noindex, para um link errado não virar cópia da home.
  const notFoundRaw = Buffer.from(
    indexTemplate.replace(/<link rel="canonical" href="[^"]*" \/>\n?/, '').replace('</head>', '    <meta name="robots" content="noindex" />\n  </head>'),
    'utf8',
  );
  const blogNotFound: StaticFile = { ...index, cacheControl: 'no-store', etag: etagFor(notFoundRaw), raw: notFoundRaw, gzip: gzipSync(notFoundRaw, { level: 6 }), brotli: null };
  // Páginas públicas da aplicação com o próprio título/canonical (e FAQ na ajuda);
  // as demais rotas sem canonical da home e com noindex (ver public-pages.ts).
  const htmlFile = (html: string, cacheControl: string): StaticFile => {
    const raw = Buffer.from(html, 'utf8');
    return { ...index, cacheControl, etag: etagFor(raw), raw, gzip: gzipSync(raw, { level: 6 }), brotli: null };
  };
  // Entrar e Criar conta: o código dessas telas só seria descoberto depois de
  // baixar e rodar o da aplicação. Avisado no HTML, chega junto.
  const authScripts = [...files.keys()]
    .filter((name) => /^\/assets\/(?:AuthPages|form-errors|google-signin)-[\w-]+\.js$/.test(name))
    .map((name) => `    <link rel="modulepreload" crossorigin href="${name}" />\n`)
    .join('');
  const publicPages = new Map<string, StaticFile>();
  for (const path of PUBLIC_APP_PATHS) {
    const html = distDir ? publicPageHtml(indexTemplate, path) : null;
    if (!html) continue;
    const auth = path === '/entrar' || path === '/criar-conta';
    publicPages.set(path, htmlFile(auth ? html.replace('</head>', `${authScripts}  </head>`) : html, 'no-cache'));
  }
  const privateIndex = distDir ? htmlFile(privateAppHtml(indexTemplate), 'no-store') : { ...index, cacheControl: 'no-store' };
  // Chave do IndexNow (Bing e outros): o buscador confere este arquivo antes de aceitar os avisos.
  const indexNowFile = htmlFile(INDEXNOW_KEY, 'public, max-age=86400');
  indexNowFile.contentType = 'text/plain; charset=utf-8';
  const landingLastmod = (/<loc>https:\/\/estoquesimples\.com\.br\/<\/loc><lastmod>([^<]*)/.exec(files.get('/sitemap.xml')?.raw.toString('utf8') ?? '')?.[1] ?? new Date().toISOString().slice(0, 10));

  const send = (request: FastifyRequest, reply: FastifyReply, file: StaticFile, status = 200): FastifyReply => {
    const accepts = String(request.headers['accept-encoding'] ?? '');
    // Revalidação: o navegador já tem esta versão (HTML em `no-cache`,
    // arquivos de public/ depois de uma hora) e só precisa de um 304.
    if (status === 200 && String(request.headers['if-none-match'] ?? '').includes(file.etag)) {
      return reply.code(304).header('ETag', file.etag).header('Cache-Control', file.cacheControl).header('Vary', 'Accept-Encoding').send('');
    }
    let body = file.raw;
    // Vídeo precisa de requisição por faixa: o Safari (iPhone, iPad, Mac) não
    // toca um <video> cujo servidor ignora `Range`, e os demais navegadores
    // usam a faixa para avançar sem baixar tudo. Só vale para arquivos sem
    // compressão — os comprimidos são texto pequeno, entregues inteiros.
    const compressed = Boolean(file.brotli || file.gzip);
    if (!compressed && status === 200) {
      reply.header('Accept-Ranges', 'bytes');
      const size = file.raw.length;
      const range = byteRange(request.headers.range, size);
      if (range === 'unsatisfiable') {
        return reply.code(416).header('Content-Range', `bytes */${size}`).header('Cache-Control', 'no-store').send('');
      }
      if (range) {
        body = file.raw.subarray(range.start, range.end + 1);
        status = 206;
        reply.header('Content-Range', `bytes ${range.start}-${range.end}/${size}`);
      }
    }
    if (file.brotli && /\bbr\b/.test(accepts)) {
      body = file.brotli;
      reply.header('Content-Encoding', 'br');
    } else if (file.gzip && /\bgzip\b/.test(accepts)) {
      body = file.gzip;
      reply.header('Content-Encoding', 'gzip');
    }
    // Esta resposta sai antes dos plugins (helmet), então os cabeçalhos de
    // segurança da página são postos aqui. HSTS só onde há HTTPS de verdade.
    if (secure) reply.header('Strict-Transport-Security', 'max-age=15552000; includeSubDomains');
    return reply
      .code(status)
      .header('Content-Type', file.contentType)
      .header('Cache-Control', file.cacheControl)
      .header('ETag', file.etag)
      .header('Vary', 'Accept-Encoding')
      .header('Content-Security-Policy', CSP)
      .header('X-Frame-Options', 'DENY')
      .header('X-Content-Type-Options', 'nosniff')
      .header('Referrer-Policy', 'strict-origin-when-cross-origin')
      .send(request.method === 'HEAD' ? '' : body);
  };

  app.addHook('onRequest', async (request, reply) => {
    const host = hostOf(request);
    if (!hosts.has(host)) return;

    const path = (request.raw.url ?? '/').split('?')[0] ?? '/';

    // `www` é só um apelido: o endereço canônico é o domínio sem prefixo.
    if (host.startsWith('www.') && hosts.has(host.slice(4))) {
      return reply.redirect(`https://${host.slice(4)}${request.raw.url ?? '/'}`, 301);
    }

    // A API da web é a mesma do app, na mesma origem.
    if (path === '/v1' || path.startsWith('/v1/')) return;
    // O orquestrador confere a saúde por qualquer host.
    if (path === '/health' || path === '/ready') return;

    if (request.method !== 'GET' && request.method !== 'HEAD') {
      return reply.code(404).send({
        error: { code: ErrorCode.NOT_FOUND, message: 'Rota não encontrada.', correlationId: request.id },
      });
    }

    // Variações do endereço de um post (barra no fim, maiúsculas) são a mesma
    // página: 301 para a forma canônica em vez de um segundo HTML indexável.
    if (/^\/blog(\/|$)/i.test(path) && path !== '/blog/feed.xml') {
      const canonicalPath = path.toLowerCase().replace(/\/+$/, '');
      if (canonicalPath !== path) {
        const query = (request.raw.url ?? '').split('?')[1];
        return reply.redirect(`${canonicalPath}${query ? `?${query}` : ''}`, 301);
      }
    }

    if (isBlogPagePath(path)) {
      const page = await blogPages.render(path, request.raw.url ?? path, indexTemplate, landingLastmod);
      if (page && 'redirect' in page) return reply.redirect(page.redirect, 301);
      if (page && 'unavailable' in page) {
        return reply.code(503).header('Retry-After', '120').header('Cache-Control', 'no-store').type('text/plain; charset=utf-8').send('Blog temporariamente indisponível. Tente de novo em instantes.');
      }
      if (page) {
        for (const [name, value] of Object.entries(page.headers ?? {})) reply.header(name, value);
        const raw = Buffer.from(page.body, 'utf8');
        return send(request, reply, { contentType: page.contentType, cacheControl: page.cacheControl, etag: etagFor(raw), raw, gzip: raw.length > 1024 ? gzipSync(raw, { level: 6 }) : null, brotli: null }, page.status);
      }
    }

    const file = files.get(path);
    if (file) {
      // Download da planilha gratuita: contado aqui, ao entregar o arquivo.
      // A página é HTML puro, sem script e sem cookie (a CSP nem permitiria
      // script inline), então não há como medir o clique no navegador — e
      // medir no servidor não depende de consentimento nem de bloqueador.
      // Só o pedido inicial conta: o navegador que retoma o download manda
      // `Range`, e isso não é um download novo.
      if (path === PLANILHA_PATH && request.method === 'GET' && !request.headers.range) {
        void trackServerEvent(app.services, {
          name: AnalyticsEventName.PLANILHA_DOWNLOADED,
          properties: { referer: hostOfReferer(request.headers.referer) },
        });
      }
      const model = SEGMENT_MODEL.exec(path)?.[1];
      if (model && request.method === 'GET' && !request.headers.range) {
        void trackServerEvent(app.services, {
          name: AnalyticsEventName.SEGMENT_MODEL_DOWNLOADED,
          properties: { file: model, referer: hostOfReferer(request.headers.referer) },
        });
      }
      return send(request, reply, file);
    }
    if (path === `/${INDEXNOW_KEY}.txt`) return send(request, reply, indexNowFile);

    // Post que não existe (ou qualquer caminho inválido sob /blog/): 404 de
    // verdade, com a SPA mostrando a própria tela de "não encontrado".
    if (path.startsWith('/blog/')) return send(request, reply, blogNotFound, 404);

    // Script de uma versão que já saiu do ar: uma aba aberta antes do deploy
    // pede a tela pelo nome antigo. Em vez de um 404 (que vira tela de erro),
    // vai um módulo mínimo que recarrega a página — e ela volta na versão nova.
    if (STALE_SCRIPT.test(path)) {
      return reply
        .code(200)
        .header('Cache-Control', 'no-store')
        .header('X-Content-Type-Options', 'nosniff')
        .type('text/javascript; charset=utf-8')
        .send(request.method === 'HEAD' ? '' : RELOAD_MODULE);
    }

    // Outro arquivo com extensão que não existe é 404 de verdade; devolver o
    // index faria o navegador tentar interpretar HTML como imagem ou estilo.
    if (/\.[a-z0-9]{2,5}$/i.test(path)) {
      return reply.code(404).header('Cache-Control', 'no-store').type('text/plain; charset=utf-8').send('Não encontrado.');
    }

    // Qualquer outra rota é da SPA: o roteador do cliente decide. A página
    // inicial fica em `no-cache` (revalida a cada visita, mas deixa o
    // navegador guardar a página para o botão Voltar); as demais, `no-store`.
    if (path === '/') return send(request, reply, landing);
    if (videoPage && path === '/video') return send(request, reply, videoPage);
    if (videoPage && path === '/video/') return reply.redirect('/video', 301);
    if (planilhaPage && path === '/planilha-de-controle-de-estoque') return send(request, reply, planilhaPage);
    if (planilhaPage && path === '/planilha-de-controle-de-estoque/') return reply.redirect('/planilha-de-controle-de-estoque', 301);
    const segmentPage = segmentPages.get(path);
    if (segmentPage) return send(request, reply, segmentPage);
    // `/Plataformas` ou `/criar-conta/` são a mesma página: 301 para a forma canônica.
    const tidy = path.toLowerCase().replace(/\/+$/, '');
    if (tidy !== path && tidy !== '' && (isSpaRoute(tidy) || segmentPages.has(tidy)) && !tidy.startsWith('/app')) {
      const query = (request.raw.url ?? '').split('?')[1];
      return reply.redirect(`${tidy}${query ? `?${query}` : ''}`, 301);
    }
    if (isPublicAppPage(path)) return send(request, reply, publicPages.get(path) ?? { ...index, cacheControl: 'no-store' });
    if (!isSpaRoute(path)) return send(request, reply, blogNotFound, 404);
    return send(request, reply, privateIndex);
  });
}
