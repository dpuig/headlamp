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

import { Icon } from '@iconify/react';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Menu from '@mui/material/Menu';
import MenuItem from '@mui/material/MenuItem';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useHistory } from 'react-router-dom';
import { NavLink, useItemLink } from './NavLink';
import { currentMark, SECTION_COMPACT_BREAKPOINT } from './SectionNav';
import type { SectionItem } from './sections';
import { useSections } from './useSections';

/** A part can hold hundreds of custom resource kinds. The rest goes in a menu. */
const MAX_VISIBLE_KINDS = 10;

function MoreKinds({ items }: { items: SectionItem[] }) {
  const { t } = useTranslation();
  const history = useHistory();
  const getLink = useItemLink();
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);

  return (
    <>
      <Button
        size="small"
        color="inherit"
        aria-haspopup="menu"
        aria-expanded={!!anchor}
        endIcon={<Icon icon="mdi:chevron-down" width={16} />}
        onClick={event => setAnchor(event.currentTarget)}
        sx={theme => ({
          color: theme.palette.sidebar.color,
          fontSize: '0.8125rem',
          py: 0.5,
          textTransform: 'none',
          '&:hover': { color: theme.palette.text.primary },
          '&:focus-visible': {
            outline: `2px solid ${theme.palette.link?.main ?? theme.palette.primary.main}`,
            outlineOffset: '-2px',
          },
        })}
      >
        {t('translation|{{ count }} more', { count: items.length })}
      </Button>
      <Menu anchorEl={anchor} open={!!anchor} onClose={() => setAnchor(null)}>
        {items.map(item => (
          <MenuItem
            key={item.name}
            dense
            onClick={() => {
              setAnchor(null);
              const { pathname, search } = getLink(item);
              if (pathname.startsWith('http')) {
                window.open(pathname, '_blank', 'noopener,noreferrer');
              } else {
                history.push({ pathname, search });
              }
            }}
          >
            {item.label}
          </MenuItem>
        ))}
      </Menu>
    </>
  );
}

/** The parts of the current section and, when the current part holds several kinds, those kinds. */
export default function SectionTabs() {
  const { t } = useTranslation();
  const {
    selected: { section, part, item: selectedItem },
  } = useSections();
  const getLink = useItemLink();

  if (!section || (section.parts.length < 2 && (part?.items.length ?? 0) < 2)) {
    return null;
  }

  let visibleKinds = part?.items ?? [];
  let moreKinds: SectionItem[] = [];
  if (visibleKinds.length > MAX_VISIBLE_KINDS) {
    const isShown = (item: SectionItem, i: number) =>
      i < MAX_VISIBLE_KINDS || item === selectedItem;
    moreKinds = visibleKinds.filter((item, i) => !isShown(item, i));
    visibleKinds = visibleKinds.filter(isShown);
  }

  return (
    <Box
      component="nav"
      aria-label={section.label}
      sx={theme => ({
        px: 4,
        backgroundColor: theme.palette.navbar.background,
        borderBottom: '1px solid',
        borderColor: 'divider',
        flexShrink: 0,
        [`@media (max-width: ${SECTION_COMPACT_BREAKPOINT - 0.05}px)`]: { px: 3 },
        [theme.breakpoints.down('sm')]: { px: 2 },
      })}
    >
      {section.parts.length > 1 && (
        <Box
          component="ul"
          sx={{
            display: 'flex',
            flexWrap: 'wrap',
            columnGap: 3,
            listStyle: 'none',
            m: 0,
            p: 0,
          }}
        >
          {section.parts.map(it => {
            const isCurrent = it === part;
            return (
              <li key={it.name}>
                <NavLink
                  {...getLink(it.items[0])}
                  current={isCurrent && (it.items[0] === selectedItem ? 'page' : true)}
                  sx={theme => ({
                    position: 'relative',
                    display: 'block',
                    py: 1.25,
                    outlineOffset: '-2px !important',
                    fontSize: '0.875rem',
                    fontWeight: isCurrent ? 700 : 400,
                    '&::after': isCurrent ? currentMark(theme) : undefined,
                  })}
                >
                  {it.label}
                </NavLink>
              </li>
            );
          })}
        </Box>
      )}
      {part && part.items.length > 1 && (
        <Box
          component="ul"
          aria-label={t('translation|Kinds in {{ name }}', { name: part.label })}
          sx={{
            display: 'flex',
            flexWrap: 'wrap',
            alignItems: 'center',
            columnGap: 2.5,
            listStyle: 'none',
            m: 0,
            p: 0,
            borderTop: section.parts.length > 1 ? '1px solid' : undefined,
            borderColor: 'divider',
          }}
        >
          {visibleKinds.map(item => {
            const isSelected = item === selectedItem;
            return (
              <li key={item.name}>
                <NavLink
                  {...getLink(item)}
                  current={isSelected ? 'page' : false}
                  sx={theme => ({
                    position: 'relative',
                    display: 'block',
                    py: 1,
                    outlineOffset: '-2px !important',
                    fontSize: '0.8125rem',
                    fontWeight: isSelected ? 700 : 400,
                    '&::after': isSelected
                      ? {
                          ...currentMark(theme),
                          background: theme.palette.text.primary,
                        }
                      : undefined,
                  })}
                >
                  {item.label}
                </NavLink>
              </li>
            );
          })}
          {moreKinds.length > 0 && (
            <li>
              <MoreKinds items={moreKinds} />
            </li>
          )}
        </Box>
      )}
    </Box>
  );
}
