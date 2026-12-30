import {
  BadRequestException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  ICoresaPublicationRepository,
  ICoresaPublicationRepositoryToken,
} from '../../adapters/repositories/ICoresaPublicationRepository';
import { CoresaPublication } from '../../entities/CoresaPublication';

export class DiscardPublicationInput {
  publicationId: number;
  requestedBy?: string;
}

/**
 * Saca del listado un borrador que nunca llegó a MercadoLibre. No toca ML:
 * lo que ya está publicado se da de baja con DeleteCoresaPublication, que
 * cierra el ítem. Es lo mismo que hace el botón "Descartar" del panel.
 */
@Injectable()
export class DiscardCoresaPublication {
  constructor(
    @Inject(ICoresaPublicationRepositoryToken)
    private readonly publications: ICoresaPublicationRepository,
  ) {}

  async execute(input: DiscardPublicationInput): Promise<CoresaPublication> {
    const publication = await this.publications.getById(input.publicationId);
    if (!publication) {
      throw new NotFoundException(
        `La publicación ${input.publicationId} no existe`,
      );
    }
    if (publication.status === 'discarded') return publication;
    if (publication.classicItemId || publication.premiumItemId) {
      throw new BadRequestException(
        `La publicación ${input.publicationId} ya está en MercadoLibre: para sacarla hay que darla de baja, no descartarla.`,
      );
    }

    return this.publications.update(input.publicationId, {
      status: 'discarded',
      errorCode: null,
      errorMessage: `Descartada por ${input.requestedBy ?? 'el panel'}`,
    });
  }
}
