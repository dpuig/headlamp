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

import type { AppTheme } from '@kinvolk/headlamp-plugin/lib/lib/AppTheme';

/** Fields that the published plugin SDK does not list yet. Older Headlamp versions ignore them. */
type MagnesiumTheme = AppTheme & {
  status: { success: string; warning: string; error: string };
  headingFontFamily: string[];
  layout: 'sidebar' | 'sections';
};

// Shared by both themes: the sections layout, nearly square planes, and one font for text and one
// for headings, with system fallbacks for scripts that the bundled Latin files do not cover.
const shared: Pick<MagnesiumTheme, 'headingFontFamily' | 'layout'> & Partial<AppTheme> = {
  layout: 'sections',
  radius: 2,
  buttonTextTransform: 'none',
  fontFamily: ["'IBM Plex Sans'", 'system-ui', 'sans-serif'],
  headingFontFamily: ["'Space Grotesk'", "'IBM Plex Sans'", 'system-ui', 'sans-serif'],
};

// Orange marks where you are and what has failed; amber marks what needs attention. Healthy is neutral,
// like the rest, so that problems are what stands out.
export const magnesiumLight: MagnesiumTheme = {
  ...shared,
  name: 'Magnesium Light',
  base: 'light',
  primary: '#111214',
  secondary: '#EAEAE6',
  secondaryContrastText: '#111214',
  text: { primary: '#111214' },
  link: { color: '#1D5DEA' },
  status: { success: '#55575C', warning: '#955C02', error: '#BA3F0C' },
  background: { default: '#F4F4F2', surface: '#FFFFFF', muted: '#EAEAE6' },
  sidebar: {
    background: '#F4F4F2',
    color: '#55575C',
    selectedBackground: '#FFFFFF',
    selectedColor: '#BA3F0C',
    actionBackground: '#111214',
  },
  navbar: { background: '#F4F4F2', color: '#111214', searchHint: '#67696E' },
  terminal: { background: '#EAEAE6', foreground: '#111214', cursor: '#BA3F0C' },
};

export const magnesiumDark: MagnesiumTheme = {
  ...shared,
  name: 'Magnesium Dark',
  base: 'dark',
  primary: '#F4F5F7',
  secondary: '#1A1D23',
  secondaryContrastText: '#F4F5F7',
  text: { primary: '#F4F5F7' },
  link: { color: '#4DA3FF' },
  // Lighter than the orange of the sidebar: status labels put this text on a tint of itself.
  status: { success: '#9CA1AC', warning: '#E59A1A', error: '#FF6F3C' },
  background: { default: '#0A0B0D', surface: '#131519', muted: '#1A1D23' },
  sidebar: {
    background: '#0A0B0D',
    color: '#9CA1AC',
    selectedBackground: '#1A1D23',
    selectedColor: '#FF5A1F',
    actionBackground: '#F4F5F7',
  },
  navbar: { background: '#0A0B0D', color: '#F4F5F7', searchHint: '#7F8591' },
  terminal: { background: '#131519', foreground: '#F4F5F7', cursor: '#FF5A1F' },
};
