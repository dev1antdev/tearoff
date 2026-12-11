/**
 * The colour of each flag as a CSS value.
 *
 * The theme's palette entries are written as variables rather than read from
 * the document: this is asked for on every Relative render, and `getColor`
 * reads the computed style each time it is called.
 */
const FLAG_COLORS: Record<string, string> = {
  NO: 'var(--color-gray-400)',
  CHECKERED: '#ffffff',
  WHITE: '#ffffff',
  BLACK: '#000000',
  DISQUALIFIED: '#000000',
  MEATBALL: 'var(--color-orange-500)',
  GREEN: 'var(--color-green-500)',
  YELLOW: 'var(--color-yellow-400)',
  BLUE: 'var(--color-blue-500)',
  RED: 'var(--color-red-500)',
  DEBRIS: 'var(--color-yellow-400)',
};

export const getFlagColor = (flagType: string): string =>
  FLAG_COLORS[flagType] ?? '#ffffff';
