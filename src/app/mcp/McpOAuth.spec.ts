import { randomBytes } from 'node:crypto';
import { McpOAuthProvider } from './McpOAuthProvider';
import { McpTokens } from './McpTokens';
import { hashPassword, McpUsers } from './McpUsers';

const SECRET = 'x'.repeat(40);

function userLine(username: string, password: string): string {
  const salt = randomBytes(16);
  return `${username}:${salt.toString('hex')}:${hashPassword(password, salt).toString('hex')}`;
}

function fakeRes() {
  const res = {
    statusCode: 200,
    body: '',
    location: '',
    status(code: number) {
      res.statusCode = code;
      return res;
    },
    set() {
      return res;
    },
    type() {
      return res;
    },
    send(body: string) {
      res.body = body;
      return res;
    },
    redirect(code: number, url: string) {
      res.statusCode = code;
      res.location = url;
    },
  };
  return res;
}

describe('McpTokens', () => {
  const tokens = new McpTokens(SECRET);

  it('firma y verifica', () => {
    const raw = tokens.sign('access', { user: 'a' }, 60);
    expect(tokens.verify(raw, 'access')).toMatchObject({
      user: 'a',
      kind: 'access',
    });
  });

  it('rechaza otro tipo, una firma tocada, un vencido o otro secreto', () => {
    const raw = tokens.sign('refresh', { user: 'a' }, 60);
    expect(tokens.verify(raw, 'access')).toBeNull();
    expect(tokens.verify(`${raw}x`, 'refresh')).toBeNull();
    expect(tokens.verify(tokens.sign('access', {}, -1), 'access')).toBeNull();
    expect(new McpTokens('y'.repeat(40)).verify(raw, 'refresh')).toBeNull();
  });

  it('no acepta un secreto corto', () => {
    expect(() => new McpTokens('corto')).toThrow('32');
  });
});

describe('McpUsers', () => {
  it('autentica con la clave correcta y con cualquier mayúscula en el usuario', () => {
    const users = new McpUsers(userLine('arturo', 'una clave larga'));
    expect(users.authenticate('Arturo', 'una clave larga')?.username).toBe(
      'arturo',
    );
    expect(users.authenticate('arturo', 'otra')).toBeNull();
    expect(users.authenticate('nadie', 'una clave larga')).toBeNull();
  });

  it('cambiar la clave invalida la huella anterior', () => {
    const before = new McpUsers(userLine('arturo', 'clave uno larga'));
    const fp = before.authenticate('arturo', 'clave uno larga')!.fingerprint;
    const after = new McpUsers(userLine('arturo', 'clave dos larga'));
    expect(before.current('arturo', fp)).not.toBeNull();
    expect(after.current('arturo', fp)).toBeNull();
  });

  it('una entrada mal escrita frena el arranque', () => {
    expect(() => new McpUsers('arturo:solo-sal')).toThrow('MCP_USERS');
  });
});

describe('McpOAuthProvider: el flujo completo', () => {
  const redirect = 'https://claude.ai/api/mcp/auth_callback';
  let users: McpUsers;
  let provider: McpOAuthProvider;

  beforeEach(() => {
    users = new McpUsers(userLine('arturo', 'una clave larga'));
    provider = new McpOAuthProvider(new McpTokens(SECRET), users);
  });

  async function register() {
    return provider.clientsStore.registerClient!({
      redirect_uris: [redirect],
      client_name: 'Claude',
      token_endpoint_auth_method: 'none',
    });
  }

  async function login(password: string) {
    const client = await register();
    const page = fakeRes();
    await provider.authorize(
      client,
      { redirectUri: redirect, codeChallenge: 'challenge', state: 'st' },
      page as never,
    );
    const request = /name="request" value="([^"]+)"/.exec(page.body)![1];
    const res = fakeRes();
    await provider.handleLogin(
      {
        body: { request, username: 'arturo', password },
        ip: '1.2.3.4',
      } as never,
      res as never,
    );
    return { client, res };
  }

  it('registra sin guardar nada: el client_id se puede volver a leer', async () => {
    const client = await register();
    expect(
      await provider.clientsStore.getClient(client.client_id),
    ).toMatchObject({
      redirect_uris: [redirect],
      client_name: 'Claude',
    });
    expect(client.client_secret).toBeUndefined();
  });

  it('no registra un redirect fuera de la lista', async () => {
    await expect(
      Promise.resolve().then(() =>
        provider.clientsStore.registerClient!({
          redirect_uris: ['https://malo.com/cb'],
        }),
      ),
    ).rejects.toThrow('redirect_uri no permitida');
  });

  it('login, código, tokens, refresh y verificación', async () => {
    const { client, res } = await login('una clave larga');
    expect(res.statusCode).toBe(302);
    const url = new URL(res.location);
    expect(url.origin + url.pathname).toBe(redirect);
    expect(url.searchParams.get('state')).toBe('st');
    const code = url.searchParams.get('code')!;

    expect(await provider.challengeForAuthorizationCode(client, code)).toBe(
      'challenge',
    );
    const tokens = await provider.exchangeAuthorizationCode(
      client,
      code,
      undefined,
      redirect,
    );
    const info = await provider.verifyAccessToken(tokens.access_token);
    expect(info.extra).toEqual({ user: 'arturo' });

    // El mismo código no se canjea dos veces.
    await expect(
      provider.exchangeAuthorizationCode(client, code, undefined, redirect),
    ).rejects.toThrow('ya se usó');

    const refreshed = await provider.exchangeRefreshToken(
      client,
      tokens.refresh_token!,
    );
    await expect(
      provider.verifyAccessToken(refreshed.access_token),
    ).resolves.toBeTruthy();
  });

  it('una clave mala vuelve a la pantalla con error y no da código', async () => {
    const { res } = await login('mala');
    expect(res.statusCode).toBe(401);
    expect(res.body).toContain('Usuario o clave incorrectos');
    expect(res.location).toBe('');
  });

  it('frena después de 5 intentos fallidos', async () => {
    for (let i = 0; i < 5; i++) await login('mala');
    const { res } = await login('una clave larga');
    expect(res.statusCode).toBe(429);
  });

  it('un token deja de valer si al usuario le cambian la clave', async () => {
    const { client, res } = await login('una clave larga');
    const code = new URL(res.location).searchParams.get('code')!;
    const tokens = await provider.exchangeAuthorizationCode(client, code);
    const renewed = new McpOAuthProvider(
      new McpTokens(SECRET),
      new McpUsers(userLine('arturo', 'clave nueva larga')),
    );
    await expect(
      renewed.verifyAccessToken(tokens.access_token),
    ).rejects.toThrow('ya no tiene acceso');
  });

  it('el código no sirve para otro cliente', async () => {
    const { res } = await login('una clave larga');
    const code = new URL(res.location).searchParams.get('code')!;
    const other = await register();
    await expect(
      provider.exchangeAuthorizationCode(other, code),
    ).rejects.toThrow();
  });
});
