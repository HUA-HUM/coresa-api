import { BadRequestException } from '@nestjs/common';
import axios, { AxiosInstance, AxiosRequestConfig } from 'axios';
import {
  MeliCategoryAttribute,
  MeliCategorySuggestion,
} from '../../../entities/MeliCategory';
import {
  PublicationCreation,
  PublicationDraft,
  PublicationValidation,
} from '../../../entities/PublicationDraft';

/**
 * Cliente de los endpoints de publicación de meli-api
 * (rama feature/meli-write-endpoints-items).
 */
export class APIMeliPublishRepository {
  constructor(private readonly axios: AxiosInstance) {}

  private get apiUrl(): string {
    const url = process.env.MERCADOLIBRE_API_URL;
    if (!url) {
      throw new Error(
        '[meli-api] MERCADOLIBRE_API_URL no está definida. Revisá el archivo .env',
      );
    }
    return url.replace(/\/$/, '');
  }

  /**
   * Los endpoints de publicación piden x-internal-api-key (el
   * SOLED_INTERNAL_API_KEY de meli-api), que no es la MERCADOLIBRE_API_KEY
   * que usan los endpoints viejos de lectura.
   */
  private get apiKey(): string {
    return String(
      process.env.MELI_API_INTERNAL_KEY ?? process.env.INTERNAL_API_KEY ?? '',
    ).trim();
  }

  private get timeout(): number {
    return Number(process.env.MERCADOLIBRE_API_TIMEOUT_MS ?? 30000);
  }

  private prepareRequest(
    method: 'GET' | 'POST' | 'PUT' | 'DELETE',
    path: string,
    query: Record<string, string | number> = {},
    data?: unknown,
  ): AxiosRequestConfig {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
    };
    if (this.apiKey) headers['x-internal-api-key'] = this.apiKey;

    const config: AxiosRequestConfig = {
      method,
      url: `${this.apiUrl}${path}`,
      headers,
      params: query,
      timeout: this.timeout,
    };
    if (data !== undefined) config.data = data;
    return config;
  }

  async predictCategories(
    title: string,
    limit = 3,
  ): Promise<MeliCategorySuggestion[]> {
    const config = this.prepareRequest('GET', '/meli/categories/predict', {
      title,
      limit,
    });
    const response = await this.axios.request(config);
    const payload: unknown = response.data;
    return Array.isArray(payload) ? (payload as MeliCategorySuggestion[]) : [];
  }

  async getCategoryAttributes(
    categoryId: string,
  ): Promise<MeliCategoryAttribute[]> {
    const config = this.prepareRequest(
      'GET',
      `/meli/categories/${encodeURIComponent(categoryId)}/attributes`,
    );
    const response = await this.axios.request(config);
    const payload = response.data as { attributes?: MeliCategoryAttribute[] };
    return Array.isArray(payload?.attributes) ? payload.attributes : [];
  }

  /**
   * La variante es un dato nuestro, no de ML: viaja en el borrador para poder
   * registrarla después, pero no va en el payload. meli-api valida el body y
   * un campo de más lo rechaza.
   */
  private payloadOf(
    draft: PublicationDraft,
  ): Omit<PublicationDraft, 'variant'> {
    const payload = { ...draft };
    delete payload.variant;
    return payload;
  }

  async validateItem(draft: PublicationDraft): Promise<PublicationValidation> {
    const config = this.prepareRequest(
      'POST',
      '/meli/items/validate',
      {},
      this.payloadOf(draft),
    );
    try {
      const response = await this.axios.request(config);
      return response.data as PublicationValidation;
    } catch (err) {
      throw this.rejectedDraft(err);
    }
  }

  /**
   * Un 400 de meli-api es el borrador mal armado (una foto con URL inválida,
   * un campo vacío), no una caída. Sin esto Nest lo devolvía como 500
   * "Internal server error" y el panel no podía mostrar el motivo. El resto
   * de los errores sigue igual.
   */
  private rejectedDraft(err: unknown): unknown {
    if (!axios.isAxiosError(err) || err.response?.status !== 400) return err;
    const message = (err.response.data as { message?: unknown })?.message;
    const reasons = (Array.isArray(message) ? message : [message])
      .map((reason) => String(reason ?? '').trim())
      .filter(Boolean);
    return new BadRequestException(
      `meli-api rechazó el borrador antes de mandarlo a MercadoLibre: ${
        reasons.join('; ') || 'sin detalle'
      }`,
    );
  }

  /**
   * Crea las dos publicaciones (clásica y premium). meli-api nunca reintenta
   * esta llamada sola, así que tampoco la reintentamos acá: un timeout puede
   * haber creado el ítem igual.
   */
  async createItem(draft: PublicationDraft): Promise<PublicationCreation> {
    const config = this.prepareRequest(
      'POST',
      '/meli/items',
      {},
      this.payloadOf(draft),
    );
    const response = await this.axios.request(config);
    return response.data as PublicationCreation;
  }

  async deleteItem(itemId: string): Promise<void> {
    const config = this.prepareRequest(
      'DELETE',
      `/meli/items/${encodeURIComponent(itemId)}`,
    );
    await this.axios.request(config);
  }

  async updateDescription(itemId: string, description: string): Promise<void> {
    const config = this.prepareRequest(
      'PUT',
      `/meli/items/${encodeURIComponent(itemId)}/description`,
      {},
      { description },
    );
    await this.axios.request(config);
  }
}
