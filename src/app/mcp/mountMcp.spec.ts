import { mountMcp } from './mountMcp';

describe('mountMcp', () => {
  const originalEnv = process.env;
  afterEach(() => {
    process.env = originalEnv;
  });

  it('una entrada mal escrita en MCP_USERS apaga el MCP sin tirar la API', () => {
    process.env = {
      ...originalEnv,
      MCP_TOKEN_SECRET: 'x'.repeat(40),
      MCP_USERS: 'arturo',
    };
    expect(mountMcp({} as never)).toBe(false);
  });

  it('un secreto corto también lo apaga sin tirar la API', () => {
    process.env = {
      ...originalEnv,
      MCP_TOKEN_SECRET: 'corto',
      MCP_USERS: `arturo:${'a'.repeat(32)}:${'b'.repeat(128)}`,
    };
    expect(mountMcp({ get: () => ({}) } as never)).toBe(false);
  });

  it('sin variables queda apagado', () => {
    process.env = { ...originalEnv, MCP_TOKEN_SECRET: '', MCP_USERS: '' };
    expect(mountMcp({} as never)).toBe(false);
  });
});
