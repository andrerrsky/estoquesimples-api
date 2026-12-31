import type { FastifyInstance } from 'fastify';
import { Readable } from 'node:stream';
import { promisify } from 'node:util';
import { createGzip, gzip } from 'node:zlib';

const gzipAsync = promisify(gzip);

/** Abaixo disto o cabeçalho do gzip e a CPU custam mais do que a economia. */
const MIN_BYTES = 1024;
const COMPRESSIBLE = /^(?:application\/(?:json|javascript|manifest\+json|xml)|text\/|image\/svg\+xml)/;

/**
 * Compacta JSON, CSV e os arquivos do painel (o JavaScript dele saía com mais
 * de 800 KB). A web pública não passa por aqui: já guarda os arquivos
 * compactados na memória (`web-app.ts`).
 *
 * Rotas de autenticação ficam de fora: resposta com segredo e texto de quem
 * pede no mesmo corpo compactado deixa medir o segredo pelo tamanho (BREACH).
 */
export function registerCompression(app: FastifyInstance): void {
  app.addHook('onSend', async (request, reply, payload) => {
    if (!payload || request.method === 'HEAD') return payload;
    if (reply.statusCode === 204 || reply.statusCode === 206 || reply.statusCode === 304) return payload;
    if (reply.getHeader('content-encoding')) return payload;
    if (/\/auth\//.test(request.url)) return payload;
    if (!COMPRESSIBLE.test(String(reply.getHeader('content-type') ?? ''))) return payload;

    const text = typeof payload === 'string' || Buffer.isBuffer(payload);
    if (text && Buffer.byteLength(payload) < MIN_BYTES) return payload;

    reply.header('vary', [reply.getHeader('vary'), 'Accept-Encoding'].flat().filter(Boolean).join(', '));
    if (!/\bgzip\b/.test(String(request.headers['accept-encoding'] ?? ''))) return payload;

    if (text) {
      const body = await gzipAsync(payload);
      reply.header('content-encoding', 'gzip').header('content-length', body.length);
      return body;
    }
    if (payload instanceof Readable) {
      reply.header('content-encoding', 'gzip').removeHeader('content-length').removeHeader('accept-ranges');
      return payload.on('error', (error) => request.log.error({ err: error }, 'falha ao ler o arquivo')).pipe(createGzip());
    }
    return payload;
  });
}
