import { describe, it, expect } from 'vitest';
import { validateProducts } from '../../src/utils/product-validation.js';

describe('Product validation', () => {
  describe('validateProducts', () => {
    it('should validate products correctly', () => {
      const products = [
        {
          id: '123',
          name: 'Valid Product',
          producer: 'Producer',
          ean: '123456',
          price: 10.99,
          pricePerLiter: 14.65,
          bottleSize: '0.75 l',
          packagingType: 'lasipullo',
          closureType: 'korkki',
          type: 'punaviinit',
          subtype: null,
          specialGroup: null,
          beerType: null,
          sortCode: 100,
          country: 'Ranska',
          region: null,
          vintage: null,
          grapes: null,
          labelNotes: null,
          description: null,
          notes: null,
          alcoholPercentage: 12.5,
          acids: null,
          sugar: null,
          energy: null,
          originalGravity: null,
          colorEBC: null,
          bitternessEBU: null,
          assortment: 'vakiovalikoima',
          isNew: false,
          updatedAt: { toDate: () => new Date() } as never,
          createdAt: { toDate: () => new Date() } as never,
        },
        {
          id: '',
          name: 'Invalid - No ID',
          producer: 'Producer',
          ean: '',
          price: 10,
          pricePerLiter: 10,
          bottleSize: '1 l',
          packagingType: null,
          closureType: null,
          type: 'oluet',
          subtype: null,
          specialGroup: null,
          beerType: null,
          sortCode: 100,
          country: 'Suomi',
          region: null,
          vintage: null,
          grapes: null,
          labelNotes: null,
          description: null,
          notes: null,
          alcoholPercentage: 5,
          acids: null,
          sugar: null,
          energy: null,
          originalGravity: null,
          colorEBC: null,
          bitternessEBU: null,
          assortment: 'vakiovalikoima',
          isNew: false,
          updatedAt: { toDate: () => new Date() } as never,
          createdAt: { toDate: () => new Date() } as never,
        },
      ];

      const { valid, invalid } = validateProducts(products);

      expect(valid).toHaveLength(1);
      expect(valid[0].id).toBe('123');
      expect(invalid).toHaveLength(1);
      expect(invalid[0].errors).toContain('Missing product ID');
    });

    it('should detect invalid alcohol percentage', () => {
      const products = [
        {
          id: '123',
          name: 'Invalid Alcohol',
          producer: 'Producer',
          ean: '123',
          price: 10,
          pricePerLiter: 10,
          bottleSize: '1 l',
          packagingType: null,
          closureType: null,
          type: 'viinit',
          subtype: null,
          specialGroup: null,
          beerType: null,
          sortCode: 100,
          country: 'Suomi',
          region: null,
          vintage: null,
          grapes: null,
          labelNotes: null,
          description: null,
          notes: null,
          alcoholPercentage: 150, // Invalid
          acids: null,
          sugar: null,
          energy: null,
          originalGravity: null,
          colorEBC: null,
          bitternessEBU: null,
          assortment: 'vakiovalikoima',
          isNew: false,
          updatedAt: { toDate: () => new Date() } as never,
          createdAt: { toDate: () => new Date() } as never,
        },
      ];

      const { valid, invalid } = validateProducts(products);

      expect(valid).toHaveLength(0);
      expect(invalid).toHaveLength(1);
      expect(invalid[0].errors.some((e) => e.includes('Invalid alcohol percentage'))).toBe(true);
    });
  });
});
