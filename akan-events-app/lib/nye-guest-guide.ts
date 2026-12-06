// Guest-facing package details from the approved v8 NYE guest guide, 6 December 2026.
// Prices stay in the editable sales catalog; historical orders use their own snapshots.
export const foodInclusions = '3 vegetarian starters, 3 non-vegetarian starters, main course and desserts.';

export const beveragePackages = [
  {
    id: 'imfl', name: 'IMFL', sections: 'Fan Pit Standing & General Standing',
    selections: [
      { category: 'Whisky', brands: '100 Pipers or Dewars White Label or Black & White' },
      { category: 'Vodka', brands: 'Smirnoff' },
      { category: 'Gin', brands: 'Xclamation' },
      { category: 'Wine', brands: 'Sula Red & White' },
    ],
  },
  {
    id: 'gold', name: 'Gold', sections: 'A & Sofa Lounge',
    selections: [
      { category: 'Whisky', brands: 'J.W. Black Label 12 Years or Chivas Regal 12 Years or Dewars 12 Years' },
      { category: 'Vodka', brands: 'Absolut' },
      { category: 'Gin', brands: 'Bombay Sapphire' },
      { category: 'Wine', brands: 'J.C Red & White or A.G Red & White' },
    ],
  },
  {
    id: 'silver', name: 'Silver', sections: 'B & C Tables',
    selections: [
      { category: 'Whisky', brands: "Ballantine's Finest or 100 Pipers 12 Years or Jameson" },
      { category: 'Vodka', brands: 'Absolut' },
      { category: 'Gin', brands: 'Bombay Sapphire' },
      { category: 'Wine', brands: 'J.C Red & White or A.G Red & White' },
    ],
  },
] as const;

export type BeveragePackageId = (typeof beveragePackages)[number]['id'];

export const sharedBeverages = [
  { category: 'Rum', selections: 'Bacardi White Rum / Dark Rum' },
  { category: 'Brews', selections: 'Rice Lager / Cider / Witbier' },
  { category: 'More to sip', selections: 'Cocktails & mocktails · Barman Special for IMFL · Aerated drinks' },
] as const;

export const beverageAvailabilityNote = 'Brands shown are selections, subject to availability. Service includes any two whiskies, one vodka and one wine brand from the listed options.';
export const beverageExclusionsNote = 'Standard pour: 30 ml. Breezer, shots, Red Bull, ginger ale and tonic water are not included.';

export const standingAreaNote = 'Fan Pit is the standing area beside the stage. General Standing is a separate standing section. Neither ticket includes a seat or table.';

export const venueSections = [
  { name: 'Sofa Lounge', range: 'S1–S3', packageId: 'gold' },
  { name: 'A Tables', range: 'A1–A18', packageId: 'gold' },
  { name: 'B Tables', range: 'B1–B16', packageId: 'silver' },
  { name: 'C Tables', range: 'C1–C20', packageId: 'silver' },
] as const;

const productGuide: Record<string, { packageId: BeveragePackageId; range?: string; standingOnly?: boolean }> = {
  'fan-stag': { packageId: 'imfl', standingOnly: true },
  'fan-couple': { packageId: 'imfl', standingOnly: true },
  'standing-stag': { packageId: 'imfl', standingOnly: true },
  'standing-couple': { packageId: 'imfl', standingOnly: true },
  'a-sofa': { packageId: 'gold', range: 'S1–S3' },
  'a-table': { packageId: 'gold', range: 'A1–A18' },
  'b-table': { packageId: 'silver', range: 'B1–B16' },
  'c-table': { packageId: 'silver', range: 'C1–C20' },
};

export function guideForProduct(productId: string) {
  const guide = productGuide[productId];
  if (!guide) return null;
  return { ...guide, packageName: beveragePackages.find(item => item.id === guide.packageId)!.name };
}
