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

import Box from '@mui/material/Box';
import type { Theme } from '@mui/material/styles';
import { useTranslation } from 'react-i18next';
import { RAIL_DRAWER_BREAKPOINT } from './breakpoints';
import { NavLink, useItemLink } from './NavLink';
import { useSections } from './useSections';

/** Width under which top-level section typography switches to compact sizing. */
export const SECTION_COMPACT_BREAKPOINT = 1180;

/** Underline that marks the current section or tab. */
export const currentMark = (theme: Theme) => ({
  content: '""',
  position: 'absolute' as const,
  left: 0,
  right: 0,
  bottom: 0,
  height: '2px',
  background: theme.palette.sidebar.selectedColor,
});

/** Links to the top-level sections, such as Overview, Workloads and Network. */
export default function SectionNav() {
  const { t } = useTranslation();
  const { sections, selected } = useSections();
  const getLink = useItemLink();

  if (sections.length === 0) {
    return null;
  }

  return (
    <Box component="nav" aria-label={t('translation|Sections')} sx={{ minWidth: 0 }}>
      <Box
        component="ul"
        sx={{
          display: 'flex',
          gap: 4,
          listStyle: 'none',
          m: 0,
          p: 0,
          overflowX: 'auto',
          scrollbarWidth: 'none',
          [`@media (max-width: ${SECTION_COMPACT_BREAKPOINT - 0.05}px)`]: { gap: 2.5 },
          '@media (max-width: 899.95px)': { gap: 2 },
        }}
      >
        {sections.map(section => {
          const isCurrent = section === selected.section;
          const isDirectPage =
            isCurrent &&
            section.parts.length === 1 &&
            section.parts[0].items.length === 1 &&
            section.parts[0].items[0] === selected.item;
          return (
            <li key={section.name}>
              <NavLink
                {...getLink(section.parts[0].items[0])}
                current={isDirectPage ? 'page' : isCurrent}
                sx={theme => ({
                  position: 'relative',
                  display: 'block',
                  py: 1.5,
                  outlineOffset: '-2px !important',
                  fontFamily: theme.typography.h1.fontFamily,
                  fontSize: '1.75rem',
                  fontWeight: isCurrent ? 500 : 400,
                  letterSpacing: '-0.02em',
                  lineHeight: 1.25,
                  [`@media (max-width: ${SECTION_COMPACT_BREAKPOINT - 0.05}px)`]: {
                    fontSize: '1.375rem',
                    py: 1.25,
                  },
                  '@media (max-width: 899.95px)': {
                    fontSize: '1.1875rem',
                    py: 1.125,
                  },
                  [`@media (max-width: ${RAIL_DRAWER_BREAKPOINT - 0.05}px)`]: {
                    fontSize: '1.125rem',
                    py: 1,
                  },
                  '&::after': isCurrent
                    ? {
                        ...currentMark(theme),
                        right: 'auto',
                        width: 'min(44px, 100%)',
                      }
                    : undefined,
                })}
              >
                {section.label}
              </NavLink>
            </li>
          );
        })}
      </Box>
    </Box>
  );
}
