import { Logger } from '@nestjs/common';
import type { Request, Response } from 'express';
import type {
  AuthorizationParams,
  OAuthServerProvider,
} from '@modelcontextprotocol/sdk/server/auth/provider.js';
import type { OAuthRegisteredClientsStore } from '@modelcontextprotocol/sdk/server/auth/clients.js';
import type { AuthInfo } from '@modelcontextprotocol/sdk/server/auth/types.js';
import type {
  OAuthClientInformationFull,
  OAuthTokens,
} from '@modelcontextprotocol/sdk/shared/auth.js';
import {
  InvalidClientMetadataError,
  InvalidGrantError,
  InvalidTokenError,
} from '@modelcontextprotocol/sdk/server/auth/errors.js';
import { McpTokens } from './McpTokens';
import { McpUsers } from './McpUsers';
import { loginPage } from './loginPage';

export const MCP_SCOPE = 'coresa';
const REQUEST_TTL = 10 * 60;
const CODE_TTL = 5 * 60;
const ACCESS_TTL = 60 * 60;
const REFRESH_TTL = 30 * 24 * 60 * 60;
const MAX_FAILURES = 5;
const FAILURE_WINDOW_MS = 15 * 60 * 1000;

/** Los hosts adonde se puede volver después del login. */
const DEFAULT_REDIRECT_HOSTS = 'claude.ai,claude.com,localhost,127.0.0.1';

interface ClientClaims {
  redirect_uris: string[];
  client_name?: string;
  token_endpoint_auth_method?: string;
  grant_types?: string[];
  response_types?: string[];
  iat: number;
}

/**
 * Servidor OAuth del MCP. Los clientes, los códigos y los tokens van
 * firmados (ver McpTokens) y no se guardan; lo único en memoria son los
 * códigos ya canjeados y los intentos de login fallidos, que se pierden con
 * un reinicio sin romper nada.
 */
export class McpOAuthProvider implements OAuthServerProvider {
  private readonly logger = new Logger('McpOAuth');
  private readonly usedCodes = new Map<string, number>();
  private readonly failures = new Map<string, number[]>();
  private readonly redirectHosts: Set<string>;

  constructor(
    private readonly tokens: McpTokens,
    private readonly users: McpUsers,
    redirectHosts = process.env.MCP_ALLOWED_REDIRECT_HOSTS ??
      DEFAULT_REDIRECT_HOSTS,
  ) {
    this.redirectHosts = new Set(
      redirectHosts
        .split(',')
        .map((host) => host.trim().toLowerCase())
        .filter(Boolean),
    );
  }

  get clientsStore(): OAuthRegisteredClientsStore {
    return {
      getClient: (clientId) => this.clientFromId(clientId),
      registerClient: (client) => this.register(client),
    };
  }

  async authorize(
    client: OAuthClientInformationFull,
    params: AuthorizationParams,
    res: Response,
  ): Promise<void> {
    const request = this.tokens.sign(
      'request',
      {
        clientId: client.client_id,
        redirectUri: params.redirectUri,
        codeChallenge: params.codeChallenge,
        state: params.state,
        resource: params.resource?.href,
      },
      REQUEST_TTL,
    );
    this.sendLogin(res, request, client, params.redirectUri);
    return Promise.resolve();
  }

  /** POST /oauth/login: el formulario de la pantalla de login. */
  handleLogin(req: Request, res: Response): Promise<void> {
    this.login(req, res);
    return Promise.resolve();
  }

  private login(req: Request, res: Response): void {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const request = this.tokens.verify(body.request, 'request');
    if (!request) {
      res
        .status(400)
        .type('text/plain')
        .send(
          'El pedido de acceso venció o no es válido. Volvé a conectar desde Claude.',
        );
      return;
    }
    const client = this.clientFromId(String(request.clientId));
    const redirectUri = String(request.redirectUri);
    if (!client || !client.redirect_uris.includes(redirectUri)) {
      res.status(400).type('text/plain').send('Cliente OAuth inválido.');
      return;
    }

    const username =
      typeof body.username === 'string' ? body.username.trim() : '';
    const password = typeof body.password === 'string' ? body.password : '';
    const throttleKey = `${req.ip ?? ''}|${username.toLowerCase()}`;
    if (this.tooManyFailures(throttleKey)) {
      this.sendLogin(res, String(body.request), client, redirectUri, {
        error: 'Demasiados intentos fallidos. Probá de nuevo en 15 minutos.',
        username,
        status: 429,
      });
      return;
    }

    const user = this.users.authenticate(username, password);
    if (!user) {
      this.recordFailure(throttleKey);
      this.logger.warn(`[login] falló para "${username}" desde ${req.ip}`);
      this.sendLogin(res, String(body.request), client, redirectUri, {
        error: 'Usuario o clave incorrectos.',
        username,
        status: 401,
      });
      return;
    }

    this.failures.delete(throttleKey);
    const code = this.tokens.sign(
      'code',
      {
        clientId: client.client_id,
        redirectUri,
        codeChallenge: request.codeChallenge,
        resource: request.resource,
        user: user.username,
        fp: user.fingerprint,
      },
      CODE_TTL,
    );
    this.logger.log(
      `[login] ${user.username} conectó ${client.client_name ?? 'un cliente'}`,
    );

    const target = new URL(redirectUri);
    target.searchParams.set('code', code);
    if (typeof request.state === 'string') {
      target.searchParams.set('state', request.state);
    }
    res.redirect(302, target.href);
  }

  async challengeForAuthorizationCode(
    client: OAuthClientInformationFull,
    authorizationCode: string,
  ): Promise<string> {
    const code = this.tokens.verify(authorizationCode, 'code');
    if (!code || code.clientId !== client.client_id) {
      throw new InvalidGrantError('Código de autorización inválido o vencido');
    }
    return Promise.resolve(String(code.codeChallenge));
  }

  async exchangeAuthorizationCode(
    client: OAuthClientInformationFull,
    authorizationCode: string,
    _codeVerifier?: string,
    redirectUri?: string,
  ): Promise<OAuthTokens> {
    const code = this.tokens.verify(authorizationCode, 'code');
    if (!code || code.clientId !== client.client_id) {
      throw new InvalidGrantError('Código de autorización inválido o vencido');
    }
    if (redirectUri !== undefined && redirectUri !== code.redirectUri) {
      throw new InvalidGrantError('redirect_uri no coincide');
    }
    this.forgetExpiredCodes();
    const jti = String(code.jti);
    if (this.usedCodes.has(jti)) {
      throw new InvalidGrantError('El código de autorización ya se usó');
    }
    this.usedCodes.set(jti, Number(code.exp) * 1000);

    const user = this.users.current(code.user, code.fp);
    if (!user) throw new InvalidGrantError('El usuario ya no tiene acceso');
    return Promise.resolve(
      this.issue(client.client_id, user.username, user.fingerprint),
    );
  }

  async exchangeRefreshToken(
    client: OAuthClientInformationFull,
    refreshToken: string,
  ): Promise<OAuthTokens> {
    const refresh = this.tokens.verify(refreshToken, 'refresh');
    if (!refresh || refresh.clientId !== client.client_id) {
      throw new InvalidGrantError('Refresh token inválido o vencido');
    }
    const user = this.users.current(refresh.user, refresh.fp);
    if (!user) throw new InvalidGrantError('El usuario ya no tiene acceso');
    return Promise.resolve(
      this.issue(client.client_id, user.username, user.fingerprint),
    );
  }

  async verifyAccessToken(token: string): Promise<AuthInfo> {
    const access = this.tokens.verify(token, 'access');
    if (!access) throw new InvalidTokenError('Token inválido o vencido');
    const user = this.users.current(access.user, access.fp);
    if (!user) throw new InvalidTokenError('El usuario ya no tiene acceso');
    return Promise.resolve({
      token,
      clientId: String(access.clientId),
      scopes: [MCP_SCOPE],
      expiresAt: Number(access.exp),
      extra: { user: user.username },
    });
  }

  private issue(
    clientId: string,
    user: string,
    fingerprint: string,
  ): OAuthTokens {
    const claims = { clientId, user, fp: fingerprint };
    return {
      access_token: this.tokens.sign('access', claims, ACCESS_TTL),
      token_type: 'bearer',
      expires_in: ACCESS_TTL,
      refresh_token: this.tokens.sign('refresh', claims, REFRESH_TTL),
      scope: MCP_SCOPE,
    };
  }

  /**
   * El client_id es el propio registro firmado, así no hace falta guardarlo.
   * El secreto, para los clientes que lo usan, se deriva del client_id.
   */
  private register(
    client: Omit<
      OAuthClientInformationFull,
      'client_id' | 'client_id_issued_at'
    >,
  ): OAuthClientInformationFull {
    for (const uri of client.redirect_uris) {
      if (!this.allowedRedirect(uri)) {
        throw new InvalidClientMetadataError(
          `redirect_uri no permitida: ${uri}`,
        );
      }
    }
    const claims: ClientClaims = {
      redirect_uris: client.redirect_uris,
      client_name: client.client_name,
      token_endpoint_auth_method: client.token_endpoint_auth_method,
      grant_types: client.grant_types,
      response_types: client.response_types,
      iat: Math.floor(Date.now() / 1000),
    };
    const clientId = this.tokens.sign('client', { ...claims });
    return this.toClientInfo(clientId, claims);
  }

  private clientFromId(
    clientId: string,
  ): OAuthClientInformationFull | undefined {
    const claims = this.tokens.verify(clientId, 'client') as
      (ClientClaims & { kind: string }) | null;
    if (!claims || !Array.isArray(claims.redirect_uris)) return undefined;
    return this.toClientInfo(clientId, claims);
  }

  private toClientInfo(
    clientId: string,
    claims: ClientClaims,
  ): OAuthClientInformationFull {
    const isPublic =
      (claims.token_endpoint_auth_method ?? 'client_secret_post') === 'none';
    return {
      client_id: clientId,
      client_id_issued_at: claims.iat,
      redirect_uris: claims.redirect_uris,
      ...(claims.client_name ? { client_name: claims.client_name } : {}),
      token_endpoint_auth_method:
        claims.token_endpoint_auth_method ?? 'client_secret_post',
      ...(claims.grant_types ? { grant_types: claims.grant_types } : {}),
      ...(claims.response_types
        ? { response_types: claims.response_types }
        : {}),
      ...(isPublic
        ? {}
        : {
            client_secret: this.tokens.derive(`client-secret:${clientId}`),
            client_secret_expires_at: 0,
          }),
    };
  }

  private allowedRedirect(uri: string): boolean {
    try {
      const url = new URL(uri);
      const host = url.hostname.toLowerCase();
      const isLocal = host === 'localhost' || host === '127.0.0.1';
      if (url.protocol !== 'https:' && !isLocal) return false;
      return [...this.redirectHosts].some(
        (allowed) => host === allowed || host.endsWith(`.${allowed}`),
      );
    } catch {
      return false;
    }
  }

  private sendLogin(
    res: Response,
    request: string,
    client: OAuthClientInformationFull,
    redirectUri: string,
    extra: { error?: string; username?: string; status?: number } = {},
  ): void {
    res
      .status(extra.status ?? 200)
      .set({
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'no-store',
        'X-Frame-Options': 'DENY',
        'Content-Security-Policy':
          "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'",
      })
      .send(
        loginPage({
          request,
          clientName: client.client_name ?? 'Un cliente MCP',
          redirectHost: new URL(redirectUri).host,
          error: extra.error,
          username: extra.username,
        }),
      );
  }

  private tooManyFailures(key: string): boolean {
    const since = Date.now() - FAILURE_WINDOW_MS;
    const recent = (this.failures.get(key) ?? []).filter((at) => at > since);
    this.failures.set(key, recent);
    return recent.length >= MAX_FAILURES;
  }

  private recordFailure(key: string): void {
    this.failures.set(key, [...(this.failures.get(key) ?? []), Date.now()]);
  }

  private forgetExpiredCodes(): void {
    const now = Date.now();
    for (const [jti, expiresAt] of this.usedCodes) {
      if (expiresAt < now) this.usedCodes.delete(jti);
    }
  }
}
