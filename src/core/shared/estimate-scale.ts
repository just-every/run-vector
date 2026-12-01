export const estimateScales = ['points', 'fibonacci', 'exponential', 'tshirt'] as const;
export type EstimateScale = typeof estimateScales[number];

export const scaleNames: Record<EstimateScale, string> = {
  points: 'Points',
  fibonacci: 'Fibonacci',
  exponential: 'Exponential',
  tshirt: 'T-shirt sizes',
};

const numericChoices = (points: number[]) => points.map(value => ({ points: value, label: String(value) }));
export const estimateChoices = {
  fibonacci: numericChoices([1, 2, 3, 5, 8, 13, 21, 34, 55, 89]),
  exponential: numericChoices([1, 2, 4, 8, 16, 32, 64]),
  tshirt: [
    { points: 1, label: 'XS' },
    { points: 2, label: 'S' },
    { points: 3, label: 'M' },
    { points: 5, label: 'L' },
    { points: 8, label: 'XL' },
  ],
};

export function estimateLabel(scale: EstimateScale, points: number) {
  const size = scale === 'tshirt' && estimateChoices.tshirt.find(choice => choice.points === points);
  return size ? size.label : `${points} ${points === 1 ? 'point' : 'points'}`;
}
