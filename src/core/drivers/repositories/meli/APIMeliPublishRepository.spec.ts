import { BadRequestException } from '@nestjs/common';
import { AxiosError, AxiosHeaders, AxiosInstance } from 'axios';
import { APIMeliPublishRepository } from './APIMeliPublishRepository';

function axiosFailing(status: number, data: unknown): AxiosInstance {
  const error = new AxiosError(
    'Request failed',
    String(status),
    undefined,
    undefined,
    {
      status,
      statusText: '',
      headers: {},
      config: { headers: new AxiosHeaders() },
      data,
    },
  );
  return {
    request: jest.fn().mockRejectedValue(error),
  } as unknown as AxiosInstance;
}

describe('APIMeliPublishRepository.validateItem', () => {
  const originalEnv = process.env;
  const draft = { sku: 'X', title: 't' } as never;

  beforeEach(() => {
    process.env = { ...originalEnv, MERCADOLIBRE_API_URL: 'https://meli.test' };
  });

  afterEach(() => {
    process.env = originalEnv;
  });

  it('un 400 de meli-api sale como BadRequest con el motivo, no como 500', async () => {
    const repo = new APIMeliPublishRepository(
      axiosFailing(400, {
        message: ['each value in pictures must be a URL address'],
        error: 'Bad Request',
        statusCode: 400,
      }),
    );

    const failure = repo.validateItem(draft);
    await expect(failure).rejects.toBeInstanceOf(BadRequestException);
    await expect(failure).rejects.toThrow(
      'each value in pictures must be a URL address',
    );
  });

  it('cualquier otro error sigue igual', async () => {
    const repo = new APIMeliPublishRepository(
      axiosFailing(502, { message: 'down' }),
    );
    await expect(repo.validateItem(draft)).rejects.toBeInstanceOf(AxiosError);
  });
});
