/*
 * Copyright 2026 The Kubernetes Authors
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 * http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { magnesiumDark, magnesiumLight } from './themes';

/** WCAG 2 relative luminance of a #RRGGBB color. */
function luminance(hex: string) {
  const [r, g, b] = [1, 3, 5].map(i => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a: string, b: string) {
  const [high, low] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (high + 0.05) / (low + 0.05);
}

/** The color seen when `color` covers `plane` with the given opacity. */
function blend(color: string, plane: string, opacity: number) {
  const channel = (hex: string, i: number) => parseInt(hex.slice(i, i + 2), 16);
  return (
    '#' +
    [1, 3, 5]
      .map(i => Math.round(channel(color, i) * opacity + channel(plane, i) * (1 - opacity)))
      .map(c => c.toString(16).padStart(2, '0'))
      .join('')
  );
}

describe.each([magnesiumLight, magnesiumDark])('$name', theme => {
  const { background, sidebar, navbar, terminal } = theme;
  const planes = [background?.default, background?.surface, background?.muted];

  const pairs: [string, string | undefined, (string | undefined)[]][] = [
    ['text', theme.text?.primary, planes],
    ['links', theme.link?.color, planes],
    ['secondary buttons', theme.secondaryContrastText, [theme.secondary]],
    ['sidebar items', sidebar?.color, [sidebar?.background, sidebar?.selectedBackground]],
    ['the selected sidebar entry', sidebar?.selectedColor, [sidebar?.background]],
    ['the top bar', navbar?.color, [navbar?.background]],
    ['the search hint', navbar?.searchHint, [navbar?.background, ...planes]],
    ['the terminal', terminal?.foreground, [terminal?.background]],
  ];

  it.each(pairs)('gives %s a contrast of at least 4.5:1', (_, color, backgrounds) => {
    for (const plane of backgrounds) {
      // A missing color gives NaN, which fails the comparison.
      expect(contrast(color ?? '', plane ?? '')).toBeGreaterThanOrEqual(4.5);
    }
  });

  it.each(['success', 'warning', 'error'] as const)(
    'gives %s text and labels a contrast of at least 4.5:1',
    status => {
      const color = theme.status[status];
      for (const plane of planes) {
        expect(contrast(color, plane ?? '')).toBeGreaterThanOrEqual(4.5);
        if (theme.base === 'dark') {
          // Headlamp's dark status labels: the color as text on a 20% tint of itself.
          expect(contrast(color, blend(color, plane ?? '', 0.2))).toBeGreaterThanOrEqual(4.5);
        }
      }
      if (theme.base === 'light') {
        // Headlamp's light status labels: white text on the solid color.
        expect(contrast('#FFFFFF', color)).toBeGreaterThanOrEqual(4.5);
      }
    }
  );

  it('bundles the first font of the text and of the headings', () => {
    const css = readFileSync('src/fonts.css', 'utf8');
    for (const fonts of [theme.fontFamily, theme.headingFontFamily]) {
      expect(css).toContain(`font-family: ${fonts?.[0]};`);
    }
  });

  it('keeps the healthy state neutral, so that only problems are colored', () => {
    const spread = (hex: string) => {
      const channels = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16));
      return Math.max(...channels) - Math.min(...channels);
    };
    expect(spread(theme.status.success)).toBeLessThan(24);
    expect(spread(theme.status.warning)).toBeGreaterThan(100);
    expect(spread(theme.status.error)).toBeGreaterThan(100);
  });
});
