import { describe, expect, it } from 'vitest';
import { color, cssText, cssVariables, darkColor, type ColorSet } from '../src/index.ts';

// WCAG relative luminance and contrast ratio.
function luminance(hex: string): number {
  const channels = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
  const [r, g, b] = channels.map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)) as [
    number,
    number,
    number,
  ];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

// Text pairs that must reach WCAG AA (4.5:1) in both themes.
function textPairs(c: ColorSet): [string, string][] {
  return [
    [c.ink, c.ground],
    [c.ink, c.surface],
    [c.inkMuted, c.surface],
    [c.inkMuted, c.ground],
    [c.inkSubtle, c.surface],
    [c.onNavy, c.navy],
    [c.onNavyMuted, c.navy],
    [c.coral, c.coralTint],
    [c.teal, c.tealTint],
    [c.indigo, c.indigoTint],
    [c.warning, c.warningTint],
    [c.danger, c.dangerTint],
    [c.mintStrong, c.surface],
    // Forms and soft panels sit on surfaceSoft.
    [c.ink, c.surfaceSoft],
    [c.inkMuted, c.surfaceSoft],
    [c.inkSubtle, c.surfaceSoft],
    [c.mintStrong, c.surfaceSoft],
    [c.mintStrong, c.ground],
    [c.danger, c.surfaceSoft],
    [c.warning, c.surface],
  ];
}

describe('tokens', () => {
  it('meets WCAG AA contrast for text in the light theme', () => {
    for (const [fg, bg] of textPairs(color))
      expect(contrast(fg, bg), `${fg} on ${bg}`).toBeGreaterThanOrEqual(4.5);
  });

  it('meets WCAG AA contrast for text in the dark theme', () => {
    for (const [fg, bg] of textPairs(darkColor))
      expect(contrast(fg, bg), `${fg} on ${bg}`).toBeGreaterThanOrEqual(4.5);
  });

  it('keeps button labels readable on the action colour', () => {
    expect(contrast(color.onMintBright, color.mint)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(color.onMint, color.mintStrong)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(darkColor.onMint, darkColor.mint)).toBeGreaterThanOrEqual(4.5);
  });

  it('keeps focus rings and control borders visible (3:1 for UI parts)', () => {
    for (const c of [color, darkColor]) {
      for (const bg of [c.surface, c.ground, c.surfaceSoft]) {
        expect(contrast(c.focusRing, bg), `focus ${c.focusRing} on ${bg}`).toBeGreaterThanOrEqual(3);
        expect(contrast(c.controlBorder, bg), `border ${c.controlBorder} on ${bg}`).toBeGreaterThanOrEqual(3);
      }
    }
  });

  it('keeps progress bars visible against their track (3:1 for graphics)', () => {
    for (const bar of [color.coralBar, color.tealBar, color.indigoBar]) {
      expect(contrast(bar, color.surfaceSoft), bar).toBeGreaterThanOrEqual(3);
    }
  });

  it('exposes tokens as CSS variables with a dark-mode block', () => {
    const vars = cssVariables();
    expect(vars['--color-mint']).toBe('#12b39b');
    expect(vars['--radius-lg']).toBe('24px');
    expect(cssText()).toContain('@media (prefers-color-scheme: dark)');
  });
});
