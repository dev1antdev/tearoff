import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const read = (file: string): string =>
  fs.readFileSync(path.resolve(process.cwd(), file), 'utf8');

/** The widget preview's policy, as directive name -> sources. */
const previewPolicy = (): Map<string, string[]> => {
  const content =
    /http-equiv="Content-Security-Policy"\s+content="([^"]+)"/.exec(
      read('index-widget-preview.html')
    )?.[1];
  expect(content).toBeDefined();
  return new Map(
    (content ?? '').split(';').map((directive) => {
      const [name, ...sources] = directive.trim().split(/\s+/);
      return [name, sources];
    })
  );
};

describe('font sources', () => {
  it('bundles every overlay face instead of asking another server for it', () => {
    const remote = [
      ...read('src/frontend/theme.css').matchAll(
        /@import\s+url\(\s*['"]?(https?:[^)'"]+)/g
      ),
    ];
    expect(remote).toEqual([]);
  });

  it('takes the five faces from Fontsource', () => {
    const css = read('src/frontend/theme.css');
    for (const packageName of [
      '@fontsource-variable/figtree',
      '@fontsource-variable/inter',
      '@fontsource-variable/noto-sans',
      '@fontsource-variable/roboto',
      '@fontsource/lato',
    ]) {
      expect(css).toContain(`@import '${packageName}/`);
    }
  });

  it('names the variable families the way Fontsource registers them', () => {
    const css = read('src/frontend/theme.css');
    expect(css).toContain("--font-sans: 'Figtree Variable', sans-serif");
    expect(css).toContain("font-family: 'Figtree Variable', sans-serif");
    expect(css).toContain("font-family: 'Inter Variable', sans-serif");
    expect(css).toContain("font-family: 'Noto Sans Variable', sans-serif");
    expect(css).toContain("font-family: 'Roboto Variable', sans-serif");
    // The canvas widgets draw in the same face.
    expect(
      read('src/frontend/domain/widgetPresentation/canvasTheme.ts')
    ).toContain("font: 'Figtree Variable, sans-serif'");
  });

  it('sets a display value Semibold under a Normal or Medium overlay', () => {
    const css = read('src/frontend/theme.css');
    expect(css).toContain('.overlay-theme-font-weight-normal');
    expect(css).toContain('.overlay-theme-font-weight-medium');
    expect(css).toContain(
      '.text-display-sm, .text-display-md, .text-display-lg'
    );
    expect(css).toContain('font-weight: var(--font-weight-semibold)');
  });

  it('gates every decorative motion rule behind the motion class and the system setting', () => {
    const css = read('src/frontend/theme.css');
    const flat = css.replace(/\s+/g, ' ');
    expect(flat).toContain('.overlay-motion .overlay-widget-body');
    expect(css).toContain(':has([data-garage-cover])');
    expect(flat).toContain('.overlay-motion .overlay-flash');
    expect(flat).toContain('transition: none');
    expect(css).toContain('prefers-reduced-motion: no-preference');
  });

  describe('the widget preview', () => {
    it('allows nothing from outside', () => {
      const policy = previewPolicy();
      expect(policy.get('style-src')).toEqual(["'self'", "'unsafe-inline'"]);
      expect(policy.get('font-src')).toEqual(["'self'", 'data:']);
      expect(policy.get('default-src')).toEqual(["'self'"]);
      expect(policy.get('script-src')).toEqual(["'self'"]);
      expect(policy.get('connect-src')).toEqual(["'self'"]);
      expect(policy.get('frame-src')).toEqual(["'none'"]);
    });
  });
});
