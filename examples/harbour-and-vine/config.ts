import type { ProductConfig } from '../../src/core/shared/product-config'

export const productConfig: ProductConfig = {
  productName: 'Harbour & Vine',
  showPoweredByCredit: false,
  signIn: {
    heading: 'Sign in to Harbour & Vine',
    description: 'Use the email address on your staff invite to open the shift operations workspace.',
  },
  theme: {
    light: {
      accent: '#762c46',
      background: '#f5efe8',
      foreground: '#281c21',
      muted: '#66565e',
      panel: '#fffaf5',
    },
    dark: {
      accent: '#f2a5bd',
      background: '#221a1f',
      foreground: '#f6eaf0',
      muted: '#c2abb6',
      panel: '#30242c',
    },
  },
}
