import { createHash, scryptSync, timingSafeEqual } from 'node:crypto';

/**
 * Usuarios del MCP, del .env: MCP_USERS=usuario:sal:hash,otro:sal:hash.
 * La sal y el hash son hex de scrypt; se generan con
 * `npm run mcp:usuario -- <usuario>`. Nunca se guarda la clave.
 *
 * La huella de la línea viaja en cada token: cambiar la clave de alguien o
 * sacarlo de la lista invalida sus tokens sin tener que guardar nada.
 */
export interface McpUser {
  username: string;
  fingerprint: string;
}

interface StoredUser extends McpUser {
  salt: Buffer;
  hash: Buffer;
}

export const SCRYPT_KEYLEN = 64;

export function hashPassword(password: string, salt: Buffer): Buffer {
  return scryptSync(password, salt, SCRYPT_KEYLEN);
}

export class McpUsers {
  private readonly users = new Map<string, StoredUser>();

  constructor(raw: string | undefined) {
    for (const entry of String(raw ?? '').split(',')) {
      const line = entry.trim();
      if (!line) continue;
      const [username, salt, hash, extra] = line.split(':');
      if (!username || !salt || !hash || extra !== undefined) {
        throw new Error(`MCP_USERS: la entrada "${username ?? line}" está mal`);
      }
      this.users.set(username.toLowerCase(), {
        username,
        salt: Buffer.from(salt, 'hex'),
        hash: Buffer.from(hash, 'hex'),
        fingerprint: createHash('sha256')
          .update(line)
          .digest('hex')
          .slice(0, 16),
      });
    }
  }

  get size(): number {
    return this.users.size;
  }

  /** El usuario si la clave es correcta; null si no. */
  authenticate(username: string, password: string): McpUser | null {
    const user = this.users.get(
      String(username ?? '')
        .trim()
        .toLowerCase(),
    );
    // Se hace el scrypt igual cuando el usuario no existe, para que el tiempo
    // de respuesta no diga qué usuarios hay.
    const salt = user?.salt ?? Buffer.alloc(16);
    const expected = user?.hash ?? Buffer.alloc(SCRYPT_KEYLEN);
    const given = hashPassword(password, salt);
    const ok =
      given.length === expected.length && timingSafeEqual(given, expected);
    return user && ok
      ? { username: user.username, fingerprint: user.fingerprint }
      : null;
  }

  /** Sigue existiendo con la misma clave que cuando se emitió el token. */
  current(username: unknown, fingerprint: unknown): McpUser | null {
    if (typeof username !== 'string') return null;
    const user = this.users.get(username.toLowerCase());
    if (!user || user.fingerprint !== fingerprint) return null;
    return { username: user.username, fingerprint: user.fingerprint };
  }
}
