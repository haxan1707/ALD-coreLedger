import { Hono } from 'hono';
import { ensureDefaultSettings } from './auth.ts';
import { registerAuthAndUserRoutes } from './routes/authUsers.ts';
import { registerClientAndCaseRoutes } from './routes/clientsCases.ts';
import { registerLedgerReportAndSettingRoutes } from './routes/ledgerReportsSettings.ts';
import type { AppEnv, Env } from './types.ts';

const app = new Hono<AppEnv>();

let settingsInitialized = false;

app.use('/api/*', async (c, next) => {
  const origin = c.req.header('origin');
  const reqOrigin = new URL(c.req.url).origin;
  if (origin && origin === reqOrigin) {
    c.header('Access-Control-Allow-Origin', origin);
    c.header('Vary', 'Origin');
  }

  if (c.req.method === 'OPTIONS') {
    c.header('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
    c.header('Access-Control-Allow-Headers', 'Content-Type, Authorization');
    c.header('Access-Control-Max-Age', '86400');
    return c.body(null, 204);
  }

  if (!settingsInitialized) {
    try {
      await ensureDefaultSettings(c.env.DB);
      settingsInitialized = true;
    } catch {
      // Schema might not be migrated yet; route handler will surface clean DB error
    }
  }

  await next();
});

registerAuthAndUserRoutes(app);
registerClientAndCaseRoutes(app);
registerLedgerReportAndSettingRoutes(app);

app.onError((err, c) => {
  console.error('Worker API unhandled error:', err);
  if (c.req.path.startsWith('/api/')) {
    return c.json(
      {
        error: err instanceof Error ? err.message : 'Internal server error.',
      },
      500
    );
  }
  return c.text('Internal Server Error', 500);
});

app.notFound((c) => {
  if (c.req.path.startsWith('/api/')) {
    return c.json({ error: `API endpoint not found: ${c.req.method} ${c.req.path}` }, 404);
  }
  return c.text('Not Found', 404);
});

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname.startsWith('/api/')) {
      return app.fetch(request, env, ctx);
    }

    if (env.ASSETS) {
      return env.ASSETS.fetch(request);
    }

    return app.fetch(request, env, ctx);
  },
};
