import type { FlagContourProps } from './FlagContour';

type FlagContourStyle = Pick<FlagContourProps, 'pattern' | 'accentColor'>;

/**
 * Flags that a single border colour cannot show clearly enough: the finish
 * is checkered, the black flag and the disqualification are outlined, and the
 * debris warning is striped. Everything else is a solid contour.
 */
const FLAG_CONTOUR_STYLES: Record<string, FlagContourStyle | undefined> = {
  'BLACK FLAG': { pattern: 'outlined', accentColor: '#ffffff' },
  CHECKERED: { pattern: 'checkered' },
  DISQUALIFIED: {
    pattern: 'outlined',
    accentColor: 'var(--color-red-500)',
  },
  DEBRIS: { pattern: 'striped', accentColor: 'var(--color-red-500)' },
};

export const getFlagContourStyle = (
  label: string
): FlagContourStyle | undefined => FLAG_CONTOUR_STYLES[label];
