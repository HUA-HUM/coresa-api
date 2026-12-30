import { DiscardCoresaPublication } from './DiscardCoresaPublication';

function repo(publication: Record<string, unknown> | null) {
  return {
    create: jest.fn(),
    update: jest
      .fn()
      .mockImplementation((id: number, changes: Record<string, unknown>) =>
        Promise.resolve({ ...publication, id, ...changes }),
      ),
    getById: jest.fn().mockResolvedValue(publication),
    getBySku: jest.fn(),
    getHistoryBySku: jest.fn(),
    list: jest.fn(),
  };
}

describe('DiscardCoresaPublication', () => {
  it('descarta un borrador que no llegó a ML', async () => {
    const publications = repo({ id: 7, sku: 'X', status: 'ready' });
    const result = await new DiscardCoresaPublication(publications).execute({
      publicationId: 7,
      requestedBy: 'arturo',
    });

    expect(result.status).toBe('discarded');
    expect(publications.update).toHaveBeenCalledWith(7, {
      status: 'discarded',
      errorCode: null,
      errorMessage: 'Descartada por arturo',
    });
  });

  it('no descarta algo que ya está en ML', async () => {
    const publications = repo({
      id: 7,
      sku: 'X',
      status: 'published',
      classicItemId: 'MLA1',
    });
    await expect(
      new DiscardCoresaPublication(publications).execute({ publicationId: 7 }),
    ).rejects.toThrow('darla de baja');
    expect(publications.update).not.toHaveBeenCalled();
  });

  it('una publicación que no existe da 404', async () => {
    await expect(
      new DiscardCoresaPublication(repo(null)).execute({ publicationId: 9 }),
    ).rejects.toThrow('no existe');
  });
});
