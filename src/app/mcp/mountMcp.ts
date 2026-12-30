import { INestApplication, Logger } from '@nestjs/common';
import type { Express, Request, Response } from 'express';
import { json, urlencoded } from 'express';
import {
  getOAuthProtectedResourceMetadataUrl,
  mcpAuthRouter,
} from '@modelcontextprotocol/sdk/server/auth/router.js';
import { requireBearerAuth } from '@modelcontextprotocol/sdk/server/auth/middleware/bearerAuth.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { CoresaMcpTools } from './CoresaMcpTools';
import { MCP_SCOPE, McpOAuthProvider } from './McpOAuthProvider';
import { McpTokens } from './McpTokens';
import { McpUsers } from './McpUsers';

const logger = new Logger('Mcp');

const message = (err: unknown) =>
  err instanceof Error ? err.message : String(err);

/**
 * Monta el MCP sobre el Express de Nest, antes de app.listen:
 *   /.well-known/*, /authorize, /token, /register  OAuth (SDK de MCP)
 *   /oauth/login                                  la pantalla de usuario y clave
 *   /mcp                                          el servidor MCP, con Bearer
 *
 * Sin MCP_TOKEN_SECRET o sin MCP_USERS no monta nada y el resto de la API
 * sigue igual.
 */
export function mountMcp(app: INestApplication): boolean {
  // Una variable mal escrita apaga el MCP, nunca la API: el publicador y los
  // crons no pueden caerse por un error en la configuración del MCP.
  try {
    return mount(app);
  } catch (err) {
    logger.error(`MCP apagado por un error de configuración: ${message(err)}`);
    return false;
  }
}

function mount(app: INestApplication): boolean {
  const secret = String(process.env.MCP_TOKEN_SECRET ?? '').trim();
  const users = new McpUsers(process.env.MCP_USERS);
  if (!secret || users.size === 0) {
    logger.warn('MCP apagado: falta MCP_TOKEN_SECRET o MCP_USERS en el .env');
    return false;
  }

  const port = Number(process.env.PORT ?? 3000);
  const issuer = new URL(
    String(process.env.MCP_ISSUER_URL ?? `http://localhost:${port}`).trim(),
  );
  const resource = new URL('/mcp', issuer);
  const provider = new McpOAuthProvider(new McpTokens(secret), users);
  const tools = app.get(CoresaMcpTools);
  const http = app.getHttpAdapter().getInstance() as Express;

  // nginx habla con Node desde el mismo host: confiar solo en loopback para
  // que req.ip sea la IP real del cliente (rate limit y logs del login).
  http.set('trust proxy', 'loopback');

  http.use(
    mcpAuthRouter({
      provider,
      issuerUrl: issuer,
      resourceServerUrl: resource,
      scopesSupported: [MCP_SCOPE],
      resourceName: 'coresa-api',
    }),
  );

  http.post(
    '/oauth/login',
    urlencoded({ extended: false, limit: '20kb' }),
    (req: Request, res: Response) => {
      provider.handleLogin(req, res).catch((err: unknown) => {
        logger.error(`[login] ${message(err)}`);
        if (!res.headersSent) res.status(500).send('Error en el login');
      });
    },
  );

  const bearer = requireBearerAuth({
    verifier: provider,
    requiredScopes: [MCP_SCOPE],
    resourceMetadataUrl: getOAuthProtectedResourceMetadataUrl(resource),
  });

  http.post(
    '/mcp',
    bearer,
    json({ limit: '1mb' }),
    (req: Request, res: Response) => {
      const server = tools.createServer();
      const transport = new StreamableHTTPServerTransport({
        sessionIdGenerator: undefined,
        enableJsonResponse: true,
      });
      res.on('close', () => {
        void transport.close();
        void server.close();
      });
      server
        .connect(transport)
        .then(() => transport.handleRequest(req, res, req.body))
        .catch((err: unknown) => {
          logger.error(`[mcp] ${message(err)}`);
          if (!res.headersSent) {
            res.status(500).json({
              jsonrpc: '2.0',
              error: { code: -32603, message: 'Error interno' },
              id: null,
            });
          }
        });
    },
  );

  const notAllowed = (_req: Request, res: Response) => {
    res
      .status(405)
      .set('Allow', 'POST')
      .json({
        jsonrpc: '2.0',
        error: { code: -32000, message: 'Método no permitido' },
        id: null,
      });
  };
  http.get('/mcp', notAllowed);
  http.delete('/mcp', notAllowed);

  logger.log(`MCP en ${resource.href} (${users.size} usuarios)`);
  return true;
}
