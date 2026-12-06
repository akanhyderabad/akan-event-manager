import type { SaleConfig } from './ticket-sales-types';

// Owner-supplied AKAN-NYE-Guest-Pricing-and-Layout-v8.pdf, reviewed 6 December 2026.
// Keep the document's abbreviated wine names rather than expanding them by guesswork.
export const GUEST_PRICING_REVIEW = 'akan-nye-guest-pricing-v8-20261206';
export const GUEST_PRICING_ARTIST = 'Ram Miryala Live';
// The v8 guide confirms Early Bird and fixed packages only. Later phase prices
// are unannounced; preserve the staff-managed tiers without treating them as approved prices.
export const GUEST_PRICING_PRICES: Record<string, Record<string, number>> = {
  'fan-stag': { early: 499900 },
  'fan-couple': { early: 899900 },
  'standing-stag': { early: 399900 },
  'standing-couple': { early: 699900 },
  'a-table': { fixed: 9900000 }, 'a-sofa': { fixed: 11900000 },
  'b-table': { fixed: 6900000 }, 'c-table': { fixed: 3900000 },
};
export const GUEST_PRICING_INCLUSIONS = `All listed ticket and table prices include taxes.

UNLIMITED FOOD INCLUDED IN EVERY PACKAGE
3 vegetarian starters, 3 non-vegetarian starters, main course and desserts.

PACKAGE GUIDE
Fan Pit Standing and General Standing tickets: standing only, with no seating or tables. IMFL beverage package.
Sofa Lounge S1–S3: 10 guests per sofa; Gold beverage package.
A Tables A1–A18: 8 guests and 4 chairs per table; Gold beverage package.
B Tables B1–B16: 6 guests and 3 chairs per table; Silver beverage package.
C Tables C1–C20: 4 guests and 2 chairs per table; Silver beverage package.

IMFL BEVERAGES
Whisky: 100 Pipers or Dewars White Label or Black & White.
Vodka: Smirnoff. Gin: Xclamation. Wine: Sula Red & White.

GOLD BEVERAGES
Whisky: J.W. Black Label 12 Years or Chivas Regal 12 Years or Dewars 12 Years.
Vodka: Absolut. Gin: Bombay Sapphire.
Wine: J.C Red & White or A.G Red & White.

SILVER BEVERAGES
Whisky: Ballantine's Finest or 100 Pipers 12 Years or Jameson.
Vodka: Absolut. Gin: Bombay Sapphire.
Wine: J.C Red & White or A.G Red & White.

IN ALL BEVERAGE PACKAGES
Bacardi White Rum / Dark Rum; Rice Lager, Cider and Witbier; cocktails and mocktails; aerated drinks.
Barman Special for IMFL.

SERVICE DETAILS
Service includes any 2 whiskies, 1 vodka and 1 wine brand from the listed options, subject to availability.
Standard pour: 30 ml.
Excludes Breezer, shots, Red Bull, ginger ale and tonic water.`;

export function reviewedGuestPricingConfig(current: SaleConfig): SaleConfig {
  return {
    ...current,
    artist: GUEST_PRICING_ARTIST,
    description: current.description.replace(/Ram Miriyala/gi, 'Ram Miryala'),
    taxMode: 'inclusive',
    inclusions: GUEST_PRICING_INCLUSIONS,
    products: current.products.map(product => product.id === 'a-sofa' ? { ...product, name: 'Sofa Lounge' } : product),
  };
}
