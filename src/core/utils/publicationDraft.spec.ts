import { CoresaProduct } from '../entities/CoresaProduct';
import {
  buildPictures,
  buildPublicationDraft,
  normalizePictureUrl,
  withProductAttributes,
  getGtin,
  isValidGtin,
  packageAttributes,
  packageDimension,
  packagedSize,
  packageWeight,
  saleTerms,
  valueAddedTax,
} from './publicationDraft';

const product: CoresaProduct = {
  SKU: 'AEB 35 SC/1',
  Descripcion: 'SERIE A, Ángulo de fijación lateral AEB 35 SC/1',
  Marca: 'Weidmuller',
  CodBarra_Unitario: '4050118376722',
  Disponible: 1050,
  CantIntermedia: 0,
  Impuestos: 'IVA_21',
  Precio_Lista_1: 1.78,
  URL_Imagen: 'https://s3.coresagroup.com/WEIDMULLER/IMG/1991920000.jpg',
};

const content = {
  title: 'Ángulo De Fijación Lateral Weidmuller Aeb 35 Sc/1',
  description: 'Texto plano.',
  model: '1991920000',
  attributes: [{ id: 'COLOR', value_id: '52055' }],
};

function build(allowed: string[] = ['BRAND', 'MODEL', 'GTIN', 'COLOR']) {
  return buildPublicationDraft({
    product,
    categoryId: 'MLA1591',
    content,
    price: 1777,
    availableQuantity: 1050,
    allowedAttributeIds: new Set(allowed),
  });
}

describe('buildPublicationDraft', () => {
  it('toma el precio y el stock ya calculados de coresa_products', () => {
    const draft = build();

    expect(draft.price).toBe(1777);
    expect(draft.available_quantity).toBe(1050);
  });

  it('completa marca, modelo y GTIN desde los datos de Coresa', () => {
    const draft = build();

    expect(draft.attributes).toEqual([
      { id: 'COLOR', value_id: '52055' },
      { id: 'BRAND', value_name: 'Weidmuller' },
      { id: 'MODEL', value_name: '1991920000' },
      { id: 'GTIN', value_name: '4050118376722' },
    ]);
  });

  it('no agrega atributos que la categoría no admite', () => {
    const draft = build(['COLOR']);

    expect(draft.attributes).toEqual([{ id: 'COLOR', value_id: '52055' }]);
  });

  it('arma el resto del borrador con los valores por defecto', () => {
    const draft = build();

    expect(draft.sku).toBe('AEB 35 SC/1');
    expect(draft.category_id).toBe('MLA1591');
    expect(draft.condition).toBe('new');
    expect(draft.pictures).toEqual([product.URL_Imagen]);
    expect(draft.shipping).toEqual({
      mode: 'me2',
      free_shipping: false,
      local_pick_up: true,
    });
    expect(draft.sale_terms?.map((term) => term.id)).toEqual([
      'WARRANTY_TYPE',
      'WARRANTY_TIME',
    ]);
  });

  it('usa el precio y el stock que le pasan, sin recalcular', () => {
    // Vienen de coresa_products; el producto crudo trae otros valores.
    const draft = buildPublicationDraft({
      product: { ...product, Precio_Lista_1: 999, Disponible: 7 },
      categoryId: 'MLA1591',
      content,
      price: 45000,
      availableQuantity: 12,
      allowedAttributeIds: new Set(['BRAND']),
    });

    expect(draft.price).toBe(45000);
    expect(draft.available_quantity).toBe(12);
  });

  it('publica solo como clásica', () => {
    expect(build().listing_types).toEqual(['gold_special']);
  });

  it('mantiene el resto del borrador al cambiar precio y stock', () => {
    const draft = buildPublicationDraft({
      product: { ...product, Disponible: 100, CantIntermedia: 6 },
      categoryId: 'MLA1591',
      content,
      price: 1777,
      availableQuantity: 1050,
      allowedAttributeIds: new Set(['BRAND']),
    });

    expect(draft.available_quantity).toBe(1050);
    expect(draft.price).toBe(1777);
    expect(draft.sku).toBe('AEB 35 SC/1');
    expect(draft.category_id).toBe('MLA1591');
  });

  it('toma el código de barras unitario como GTIN cuando es válido', () => {
    expect(getGtin(product)).toBe('4050118376722');
    expect(getGtin({ ...product, CodBarra_Unitario: undefined })).toBe('');
  });

  it('cae al código master cuando el unitario no cierra', () => {
    // Caso real de Coresa: al unitario le sobra un cero.
    expect(
      getGtin({
        ...product,
        CodBarra_Unitario: '40501183767220',
        CodBarra_Master: '4050118376722',
      }),
    ).toBe('4050118376722');
  });

  it('no manda GTIN si ninguno de los dos códigos es válido', () => {
    expect(
      getGtin({
        ...product,
        CodBarra_Unitario: '40501183767220',
        CodBarra_Master: '123',
      }),
    ).toBe('');
  });

  it('valida el dígito verificador y el largo', () => {
    expect(isValidGtin('4050118376722')).toBe(true);
    expect(isValidGtin('6942431492754')).toBe(true);
    expect(isValidGtin('40501183767220')).toBe(false);
    expect(isValidGtin('4050118376723')).toBe(false);
    expect(isValidGtin('12345')).toBe(false);
    expect(isValidGtin('405011837672A')).toBe(false);
    expect(isValidGtin('')).toBe(false);
  });
});

describe('atributos de paquete e impuestos', () => {
  it('agrega los cuatro datos del paquete que pide ML', () => {
    const draft = buildPublicationDraft({
      product: {
        ...product,
        Alto_cm: 1.8,
        Ancho_cm: 3.8,
        Largo_cm: 7.3,
        Peso_kg: 0.01,
      },
      categoryId: 'MLA1591',
      content,
      price: 1777,
      availableQuantity: 1050,
      allowedAttributeIds: new Set(['BRAND']),
    });
    const ids = draft.attributes.map((attribute) => attribute.id);

    expect(ids).toEqual(
      expect.arrayContaining([
        'SELLER_PACKAGE_HEIGHT',
        'SELLER_PACKAGE_WIDTH',
        'SELLER_PACKAGE_LENGTH',
        'SELLER_PACKAGE_WEIGHT',
      ]),
    );
  });

  it('redondea las dimensiones para arriba y pasa el peso a gramos', () => {
    const draft = buildPublicationDraft({
      product: {
        ...product,
        Alto_cm: 1.8,
        Ancho_cm: 3.8,
        Largo_cm: 7.3,
        Peso_kg: 0.01,
      },
      categoryId: 'MLA1591',
      content,
      price: 1777,
      availableQuantity: 1050,
      allowedAttributeIds: new Set<string>(),
    });
    const paquete = Object.fromEntries(
      draft.attributes.map((attribute) => [attribute.id, attribute.value_name]),
    );

    expect(paquete.SELLER_PACKAGE_HEIGHT).toBe('2 cm');
    expect(paquete.SELLER_PACKAGE_WIDTH).toBe('4 cm');
    expect(paquete.SELLER_PACKAGE_LENGTH).toBe('8 cm');
    expect(paquete.SELLER_PACKAGE_WEIGHT).toBe('10 g');
  });

  it('no manda ningún dato de paquete si falta alguno', () => {
    const draft = buildPublicationDraft({
      product: { ...product, Peso_kg: 0 },
      categoryId: 'MLA1591',
      content,
      price: 1777,
      availableQuantity: 1050,
      allowedAttributeIds: new Set<string>(),
    });

    expect(
      draft.attributes.filter((attribute) =>
        attribute.id.startsWith('SELLER_PACKAGE'),
      ),
    ).toEqual([]);
  });

  it('traduce el IVA de Coresa al formato de ML', () => {
    expect(valueAddedTax({ SKU: 'X', Impuestos: 'IVA_21' })).toBe('21 %');
    expect(valueAddedTax({ SKU: 'X', Impuestos: 'IVA_10.5' })).toBe('10.5 %');
    expect(valueAddedTax({ SKU: 'X', Impuestos: '' })).toBe('');
  });

  it('agrega IVA y derecho de importación cuando la categoría los admite', () => {
    const draft = buildPublicationDraft({
      product: { ...product, Impuestos: 'IVA_21' },
      categoryId: 'MLA1591',
      content,
      price: 1777,
      availableQuantity: 1050,
      allowedAttributeIds: new Set(['VALUE_ADDED_TAX', 'IMPORT_DUTY']),
    });
    const porId = Object.fromEntries(
      draft.attributes.map((attribute) => [attribute.id, attribute.value_name]),
    );

    expect(porId.VALUE_ADDED_TAX).toBe('21 %');
    expect(porId.IMPORT_DUTY).toBe('0 %');
  });
  it('publica solo el tipo de la variante y lo deja anotado en el borrador', () => {
    const draft = buildPublicationDraft({
      product,
      categoryId: 'MLA1591',
      content,
      price: 1777,
      availableQuantity: 1050,
      allowedAttributeIds: new Set(['BRAND']),
      variant: {
        listingType: 'gold_pro',
        unitsPerListing: 6,
        modalidad: 'x12',
        priceFactor: 1.15,
      },
    });

    expect(draft.listing_types).toEqual(['gold_pro']);
    // La variante viaja en el borrador para poder registrarla cuando ML
    // devuelva el MLA; se saca del payload antes de mandarlo a meli-api.
    expect(draft.variant?.unitsPerListing).toBe(6);
  });

  it('un pack se publica con el código de la caja', () => {
    const draft = buildPublicationDraft({
      // Como BFST19G-2WW: trae el código de la unidad y el de la caja.
      product: { ...product, CodBarra_Master: '74283255713108' },
      categoryId: 'MLA1591',
      content,
      price: 1777,
      availableQuantity: 175,
      allowedAttributeIds: new Set([
        'BRAND',
        'MODEL',
        'GTIN',
        'EMPTY_GTIN_REASON',
        'COLOR',
      ]),
      variant: {
        listingType: 'gold_special',
        unitsPerListing: 6,
        modalidad: 'contado',
        priceFactor: 1,
      },
    });

    // Probado contra ML: en las categorías donde el GTIN es obligatorio, el
    // motivo de GTIN vacío NO alcanza como reemplazo. Y el código de la caja
    // es el que de verdad describe lo que se despacha.
    expect(draft.attributes).toContainEqual({
      id: 'GTIN',
      value_name: '74283255713108',
    });
    expect(draft.attributes.map((a) => a.id)).not.toContain(
      'EMPTY_GTIN_REASON',
    );
  });
});

describe('packageWeight', () => {
  it('siempre manda gramos enteros', () => {
    // ML: "Only integers are accepted for dimensions and weight, with
    // centimeters 'cm' for dimensions and grams 'g' for weight". Un "1.3 kg"
    // hace que rechace la publicación entera.
    expect(packageWeight(1.3)).toBe('1300 g');
    expect(packageWeight(0.21)).toBe('210 g');
    expect(packageWeight(12)).toBe('12000 g');
    expect(packageWeight(0.0001)).toBe('1 g');
    expect(packageWeight(0)).toBe('');
  });

  it('las dimensiones van en cm enteros', () => {
    expect(packageDimension(22.4)).toBe('23 cm');
    expect(packageDimension(0)).toBe('');
  });
});

describe('términos de venta y envío', () => {
  const env = process.env;
  beforeEach(() => {
    process.env = { ...env };
    delete process.env.MELI_HANDLING_TIME_DAYS;
    delete process.env.MELI_SHIPPING_TAGS;
    delete process.env.MELI_LOCAL_PICK_UP;
  });
  afterEach(() => {
    process.env = env;
  });

  it('la garantía del vendedor es de 12 meses', () => {
    expect(saleTerms()).toEqual([
      { id: 'WARRANTY_TYPE', value_name: 'Garantía del vendedor' },
      { id: 'WARRANTY_TIME', value_name: '12 meses' },
    ]);
  });

  it('agrega el tiempo de disponibilidad cuando está configurado', () => {
    process.env.MELI_HANDLING_TIME_DAYS = '5';

    expect(saleTerms()).toContainEqual({
      id: 'MANUFACTURING_TIME',
      value_name: '5 días',
    });
  });

  it('sin configurar, no inventa un plazo de entrega', () => {
    // Prometer un plazo que no podemos cumplir es peor que no prometer nada.
    expect(saleTerms().map((t) => t.id)).not.toContain('MANUFACTURING_TIME');
  });

  it('publica con retiro en persona', () => {
    expect(build().shipping.local_pick_up).toBe(true);
  });

  it('manda tags vacíos solo si se pidió: ausente y vacío no son lo mismo', () => {
    expect(build().shipping.tags).toBeUndefined();

    process.env.MELI_SHIPPING_TAGS = '';
    expect(build().shipping.tags).toEqual([]);
  });
});

describe('paquete de un pack', () => {
  // El set de cuchillas: 40 g y 10x3x2 cm la unidad.
  const cuchillas = {
    SKU: 'JDMK1K61',
    Alto_cm: 10,
    Ancho_cm: 3,
    Largo_cm: 2,
    Peso_kg: 0.04,
  } as CoresaProduct;

  it('multiplica el peso por las unidades que van en la caja', () => {
    // Declarar 40 g donde van 800 g es pagar de menos un envío que igual hay
    // que despachar: ML cobra por este dato.
    expect(packagedSize(cuchillas, 20).kg).toBeCloseTo(0.8, 6);
    expect(packagedSize(cuchillas, 1).kg).toBeCloseTo(0.04, 6);
  });

  it('apila sobre el lado más chico, que es como se arma la caja', () => {
    const veinte = packagedSize(cuchillas, 20);

    expect(veinte.alto).toBe(10);
    expect(veinte.ancho).toBe(3);
    expect(veinte.largo).toBe(40);
  });

  it('una unidad suelta queda igual que antes', () => {
    expect(packagedSize(cuchillas, 1)).toEqual({
      alto: 10,
      ancho: 3,
      largo: 2,
      kg: 0.04,
    });
  });

  it('estira un solo lado aunque los tres midan lo mismo', () => {
    const cubo = {
      Alto_cm: 5,
      Ancho_cm: 5,
      Largo_cm: 5,
      Peso_kg: 1,
    } as CoresaProduct;

    const seis = packagedSize(cubo, 6);

    expect([seis.alto, seis.ancho, seis.largo].sort((a, b) => a - b)).toEqual([
      5, 5, 30,
    ]);
  });

  it('lo que llega a ML son enteros en cm y g', () => {
    expect(packageAttributes(cuchillas, 20)).toEqual([
      { id: 'SELLER_PACKAGE_HEIGHT', value_name: '10 cm' },
      { id: 'SELLER_PACKAGE_WIDTH', value_name: '3 cm' },
      { id: 'SELLER_PACKAGE_LENGTH', value_name: '40 cm' },
      { id: 'SELLER_PACKAGE_WEIGHT', value_name: '800 g' },
    ]);
  });
});

describe('motivo de GTIN vacío', () => {
  const allowed = new Set(['BRAND', 'GTIN', 'EMPTY_GTIN_REASON']);
  const contenido = { ...content, attributes: [] };

  function attrs(producto: CoresaProduct, unidades: number) {
    return withProductAttributes(
      [],
      producto,
      contenido,
      allowed,
      unidades,
    ).reduce<Record<string, string | undefined>>((acc, a) => {
      acc[a.id] = a.value_name ?? a.value_id;
      return acc;
    }, {});
  }

  it('una unidad con código válido manda el GTIN', () => {
    expect(attrs(product, 1).GTIN).toBe('4050118376722');
    expect(attrs(product, 1).EMPTY_GTIN_REASON).toBeUndefined();
  });

  it('un pack usa el código de la caja y no el de la unidad', () => {
    const conCaja = {
      ...product,
      CodBarra_Master: '74283255713108',
    } as CoresaProduct;

    expect(attrs(conCaja, 20).GTIN).toBe('74283255713108');
    expect(attrs(conCaja, 1).GTIN).toBe('4050118376722');
    expect(attrs(conCaja, 20).EMPTY_GTIN_REASON).toBeUndefined();
  });

  it('si la caja no tiene código válido, cae al de la unidad', () => {
    const sinMaster = { ...product, CodBarra_Master: '' } as CoresaProduct;

    expect(attrs(sinMaster, 20).GTIN).toBe('4050118376722');
  });

  it('sin código de barras válido dice que no tiene código registrado', () => {
    const sinCodigo = {
      ...product,
      CodBarra_Unitario: 'N',
      CodBarra_Master: '',
    } as CoresaProduct;

    expect(attrs(sinCodigo, 1).GTIN).toBeUndefined();
    expect(attrs(sinCodigo, 1).EMPTY_GTIN_REASON).toBe('17055160');
  });

  it('no lo manda si la categoría no lo admite', () => {
    const sinAtributo = withProductAttributes(
      [],
      product,
      contenido,
      new Set(['BRAND']),
      20,
    );

    expect(sinAtributo.map((a) => a.id)).not.toContain('EMPTY_GTIN_REASON');
  });
});

describe('fotos de Coresa', () => {
  const base = { SKU: 'X' } as CoresaProduct;

  it('codifica los espacios que trae el SKU en la URL (los de Chint)', () => {
    expect(
      buildPictures({
        ...base,
        URL_Imagen:
          'https://s3.coresagroup.com/CHINT/B2B/NXC-16M 4 220V 50-60Hz.png',
      }),
    ).toEqual([
      'https://s3.coresagroup.com/CHINT/B2B/NXC-16M%204%20220V%2050-60Hz.png',
    ]);
  });

  it('no vuelve a codificar lo que ya viene codificado', () => {
    expect(
      normalizePictureUrl(
        'https://s3.coresagroup.com/CHINT/B2B/NXB-125%202P.png',
      ),
    ).toBe('https://s3.coresagroup.com/CHINT/B2B/NXB-125%202P.png');
  });

  it('deja igual una URL sin caracteres raros', () => {
    expect(
      normalizePictureUrl(
        'https://s3.coresagroup.com/CORESA/1500png/PC12NW.png',
      ),
    ).toBe('https://s3.coresagroup.com/CORESA/1500png/PC12NW.png');
  });

  it('sin foto, o con algo que no es una URL, no devuelve fotos', () => {
    expect(buildPictures({ ...base, URL_Imagen: '' })).toEqual([]);
    expect(buildPictures({ ...base, URL_Imagen: '   ' })).toEqual([]);
    expect(buildPictures({ ...base, URL_Imagen: 'sin-foto.png' })).toEqual([]);
    expect(buildPictures({ ...base, URL_Imagen: 'ftp://x/y.png' })).toEqual([]);
  });
});
