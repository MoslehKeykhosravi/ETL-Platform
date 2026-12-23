import 'dotenv/config';
import express from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer as createViteServer } from 'vite';
import { v1Router } from './src/server/api/v1-router.ts';
import { internalWorkerRouter } from './src/server/api/internal-worker-router.ts';
import { isPostgresConfigured } from './src/db/index.ts';
import { ensureAuthSchema } from './src/server/auth/schema-ensure.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

async function bootstrap() {
  if (isPostgresConfigured()) {
    ensureAuthSchema().catch((err) => {
      console.warn('Auth schema initialization deferred until DB is reachable:', err instanceof Error ? err.message : err);
    });
  }

  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '2mb' }));

  app.use('/api/v1', v1Router);
  app.use('/api/internal/v1', internalWorkerRouter);

  const isProd = process.env['NODE_ENV'] === 'production';
  const http = await import('node:http');
  const httpServer = http.createServer(app);

  if (!isProd) {
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: { server: httpServer },
        ws: false,
      },
      appType: 'spa',
    });

    // Vite 8 injects a WebSocket transport inside /@vite/client even when HMR/WS are disabled,
    // which causes failed ws://...:24678 errors behind Cloud Run HTTPS previews.
    // Intercept /@vite/client to keep style/context exports working without opening a WebSocket.
    app.get('/@vite/client', async (_req, res, next) => {
      try {
        const result = await vite.transformRequest('/@vite/client');
        if (!result) {
          next();
          return;
        }
        const patched = result.code.replace(
          'async connect(handlers) {',
          'async connect(_handlers) { return;',
        );
        res.status(200).set({ 'Content-Type': 'application/javascript' }).end(patched);
      } catch (err) {
        next(err);
      }
    });

    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.use((req, res, next) => {
      if (req.path.startsWith('/api/')) {
        next();
        return;
      }
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const port = Number.parseInt(process.env['PORT'] ?? '3000', 10);
  httpServer.listen(port, '0.0.0.0', () => {
    console.log(`Meridian Control Plane listening on http://0.0.0.0:${port}`);
  });
}

bootstrap().catch((err) => {
  console.error('Failed to start Meridian server:', err);
  process.exit(1);
});
