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
});
