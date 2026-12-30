import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';

/**
 * Tokens firmados con HMAC: el servidor no guarda nada. Sirve porque
 * coresa-api no tiene base de datos y corre en un solo proceso. Para cortar
 * todos los accesos de golpe alcanza con rotar MCP_TOKEN_SECRET.
 */
export type McpTokenKind = 'request' | 'code' | 'access' | 'refresh' | 'client';

export interface McpTokenPayload {
  kind: McpTokenKind;
  exp?: number;
  jti?: string;
  [key: string]: unknown;
}

const encode = (value: Buffer | string) =>
  Buffer.from(value).toString('base64url');

export class McpTokens {
  constructor(private readonly secret: string) {
    if (secret.length < 32) {
      throw new Error('MCP_TOKEN_SECRET tiene que tener 32 caracteres o más');
    }
  }

  sign(
    kind: McpTokenKind,
    claims: Record<string, unknown>,
    ttlSeconds?: number,
  ): string {
    const payload: McpTokenPayload = {
      ...claims,
      kind,
      jti: randomUUID(),
      ...(ttlSeconds === undefined
        ? {}
        : { exp: Math.floor(Date.now() / 1000) + ttlSeconds }),
    };
    const body = encode(JSON.stringify(payload));
    return `${body}.${this.mac(body)}`;
  }

  /** null si la firma no cierra, si venció o si es de otro tipo. */
  verify(raw: unknown, kind: McpTokenKind): McpTokenPayload | null {
    if (typeof raw !== 'string') return null;
    const [body, mac, extra] = raw.split('.');
    if (!body || !mac || extra !== undefined) return null;

    const expected = Buffer.from(this.mac(body));
    const given = Buffer.from(mac);
    if (expected.length !== given.length || !timingSafeEqual(expected, given)) {
      return null;
    }

    let payload: McpTokenPayload;
    try {
      payload = JSON.parse(
        Buffer.from(body, 'base64url').toString('utf8'),
      ) as McpTokenPayload;
    } catch {
      return null;
    }
    if (payload?.kind !== kind) return null;
    if (payload.exp !== undefined && payload.exp < Date.now() / 1000) {
      return null;
    }
    return payload;
  }

  /** Un valor derivado del secreto, estable: el secreto de un cliente OAuth. */
  derive(purpose: string): string {
    return this.mac(`derive:${purpose}`);
  }

  private mac(value: string): string {
    return createHmac('sha256', this.secret).update(value).digest('base64url');
  }
}
