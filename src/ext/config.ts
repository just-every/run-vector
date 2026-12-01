// Buyer-owned product configuration. Change these values to personalise the deployment.
// The product name is the one `rer setup` saves in src/branding.json, which sign-in also reads.
import type { ProductConfig } from '../core/shared/product-config'
import branding from '../branding.json'

export const productConfig = {
  productName: branding.name,
  showPoweredByCredit: true,
  theme: {
    light: {
      accent: '#2446dc',
      background: '#f4f0e6',
      foreground: '#171a20',
      muted: '#5d6067',
      panel: '#fbf9f3',
    },
    dark: {
      accent: '#8ea4ff',
      background: '#15171c',
      foreground: '#eceae4',
      muted: '#a6a59f',
      panel: '#1c1f25',
    },
  },
} satisfies ProductConfig
