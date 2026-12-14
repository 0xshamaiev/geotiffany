import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import http, { type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';

export interface StaticRangeServer {
  server: Server;
  baseUrl: string;
  close(): Promise<void>;
}

export async function startStaticRangeServer(rootDir: string): Promise<StaticRangeServer> {
  const server = http.createServer(async (req, res) => {
    try {
      const reqUrl = new URL(req.url ?? '/', 'http://127.0.0.1');
      const relPath = decodeURIComponent(reqUrl.pathname).replace(/^\/+/, '');
      const fullPath = path.resolve(rootDir, relPath);
      if (!fullPath.startsWith(path.resolve(rootDir))) {
        res.statusCode = 403;
        res.end('Forbidden');
        return;
      }

      const fileStat = await stat(fullPath);
      const totalSize = fileStat.size;
      const rangeHeader = req.headers.range;

      res.setHeader('Accept-Ranges', 'bytes');

      if (rangeHeader) {
        const match = rangeHeader.match(/bytes=(\d+)-(\d*)/);
        if (!match) {
          res.statusCode = 416;
          res.setHeader('Content-Range', `bytes */${totalSize}`);
          res.end();
          return;
        }
        const start = Number.parseInt(match[1], 10);
        const end = match[2]
          ? Math.min(Number.parseInt(match[2], 10), totalSize - 1)
          : totalSize - 1;
        if (start >= totalSize || start > end) {
          res.statusCode = 416;
          res.setHeader('Content-Range', `bytes */${totalSize}`);
          res.end();
          return;
        }

        res.statusCode = 206;
        res.setHeader('Content-Range', `bytes ${start}-${end}/${totalSize}`);
        res.setHeader('Content-Length', String(end - start + 1));
        createReadStream(fullPath, { start, end }).pipe(res);
        return;
      }

      res.statusCode = 200;
      res.setHeader('Content-Length', String(totalSize));
      createReadStream(fullPath).pipe(res);
    } catch {
      res.statusCode = 404;
      res.end('Not Found');
    }
  });

  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve());
  });

  const address = server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${address.port}`;

  return {
    server,
    baseUrl,
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      }),
  };
}
