import {
  createServer,
  request as httpRequest,
  type IncomingHttpHeaders,
  type IncomingMessage,
  type ServerResponse
} from 'http';
import type { AddressInfo } from 'net';

/**
 * A reverse proxy that caches the app's /_next/static files by URL alone, as an nginx `proxy_cache`
 * or a CDN in front of a deployment does: whichever request comes first decides the headers
 * everyone after it gets. Every other request passes through.
 */
export interface IUrlKeyedCache {
  /** The proxy's origin, `http://localhost:<port>`. */
  readonly origin: string;
  /** How many requests for `path` (with its query) were answered from the cache. */
  hits(path: string): number;
  close(): Promise<void>;
}

interface ICachedAnswer {
  status: number;
  headers: IncomingHttpHeaders;
  body: Buffer;
}

const STATIC_FILE = /\/_next\/static\//;

const readBody = async (message: IncomingMessage): Promise<Buffer> => {
  const chunks: Buffer[] = [];
  for await (const chunk of message) chunks.push(chunk);
  return Buffer.concat(chunks);
};

/** Starts a cache in front of the app at `upstreamOrigin`, on a free port. */
export async function startUrlKeyedCache(upstreamOrigin: string): Promise<IUrlKeyedCache> {
  const cached = new Map<string, ICachedAnswer>();
  const hits = new Map<string, number>();

  const askUpstream = (request: IncomingMessage, headers: IncomingHttpHeaders): Promise<IncomingMessage> =>
    new Promise((resolve, reject) => {
      const upstream = httpRequest(
        new URL(request.url ?? '/', upstreamOrigin),
        { method: request.method, headers },
        resolve
      );
      upstream.on('error', reject);
      request.pipe(upstream);
    });

  const answerStaticFile = async (request: IncomingMessage, response: ServerResponse, url: string) => {
    let answer = cached.get(url);
    if (answer) {
      hits.set(url, (hits.get(url) ?? 0) + 1);
    } else {
      // The whole file, whatever part or version of it this client asked for.
      const {
        range: _range,
        'if-none-match': _etag,
        'if-modified-since': _since,
        ...headers
      } = request.headers;
      const upstream = await askUpstream(request, headers);
      answer = {
        status: upstream.statusCode ?? 502,
        headers: upstream.headers,
        body: await readBody(upstream)
      };
      if (answer.status === 200) cached.set(url, answer);
    }
    const { 'transfer-encoding': _encoding, ...headers } = answer.headers;
    response.writeHead(answer.status, { ...headers, 'content-length': answer.body.length });
    response.end(answer.body);
  };

  const answer = async (request: IncomingMessage, response: ServerResponse) => {
    const url = request.url ?? '/';
    if (request.method === 'GET' && STATIC_FILE.test(url)) {
      await answerStaticFile(request, response, url);
      return;
    }
    const upstream = await askUpstream(request, request.headers);
    response.writeHead(upstream.statusCode ?? 502, upstream.headers);
    upstream.on('error', (error) => response.destroy(error));
    upstream.pipe(response);
  };

  const server = createServer((request, response) => {
    answer(request, response).catch((error: Error) => {
      if (response.headersSent) {
        response.destroy(error);
        return;
      }
      response.writeHead(502, { 'content-type': 'text/plain' });
      response.end(String(error));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, resolve));
  const { port } = server.address() as AddressInfo;

  return {
    origin: `http://localhost:${port}`,
    hits: (path) => hits.get(path) ?? 0,
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      })
  };
}
