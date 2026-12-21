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
import { visuallyHidden } from '@mui/utils';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useHistory } from 'react-router-dom';
import { NavLink, useItemLink } from './NavLink';
import { currentMark, SECTION_COMPACT_BREAKPOINT } from './SectionNav';
import type { SectionItem } from './sections';
import { type TabStatusEntry, useTabStatus } from './TabStatus';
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

function formatTabStatusSrText(
  label: string,
  status: TabStatusEntry,
  t: (key: string, opts?: Record<string, unknown>) => string
): string | null {
  if (status.unavailable) {
    return `${label}, ${t('translation|unavailable')}`;
  }
  if (status.total === undefined) {
    return null;
  }
  const parts = [label, String(status.total)];
  if ((status.failed ?? 0) > 0) {
    parts.push(t('translation|{{ count }} failing', { count: status.failed }));
  } else if ((status.degraded ?? 0) > 0) {
    parts.push(t('translation|{{ count }} partial', { count: status.degraded }));
  }
  return parts.join(', ');
}

function TabStatusBadge({ status }: { status?: TabStatusEntry }) {
  if (!status || (!status.unavailable && status.total === undefined)) {
    return null;
  }

  if (status.unavailable) {
    return (
      <Box
        component="span"
        sx={theme => ({
          display: 'inline-flex',
          alignItems: 'center',
          gap: 0.25,
          ml: 0.75,
          color: theme.palette.warning.main,
          fontSize: '0.75rem',
          fontWeight: 600,
          lineHeight: 1,
        })}
      >
        <svg width="11" height="11" viewBox="0 0 16 16" fill="none" aria-hidden="true">
          <rect x="3" y="7" width="10" height="7" rx="1" stroke="currentColor" strokeWidth="1.5" />
          <path d="M5.5 7V5a2.5 2.5 0 0 1 5 0v2" stroke="currentColor" strokeWidth="1.5" />
        </svg>
        <span>—</span>
      </Box>
    );
  }

  const failed = status.failed ?? 0;
  const degraded = status.degraded ?? 0;

  return (
    <Box
      component="span"
      sx={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: 0.5,
        ml: 0.75,
        fontSize: '0.75rem',
        fontVariantNumeric: 'tabular-nums',
        lineHeight: 1,
      }}
    >
      <Box
        component="span"
        sx={theme => ({ color: theme.palette.navbar.searchHint, fontWeight: 400 })}
      >
        {status.total}
      </Box>
      {failed > 0 && (
        <Box
          component="span"
          sx={theme => ({
            display: 'inline-flex',
            alignItems: 'center',
            gap: 0.25,
            color: theme.palette.error.main,
            fontWeight: 600,
          })}
        >
          <svg width="8" height="8" viewBox="0 0 8 8">
            <polygon points="4,0.5 7.5,4 4,7.5 0.5,4" fill="currentColor" />
          </svg>
          <span>{failed}</span>
        </Box>
      )}
      {failed === 0 && degraded > 0 && (
        <Box
          component="span"
          sx={theme => ({
            display: 'inline-flex',
            alignItems: 'center',
            gap: 0.25,
            color: theme.palette.warning.main,
            fontWeight: 600,
          })}
        >
          <svg width="8" height="8" viewBox="0 0 8 8">
            <circle cx="4" cy="4" r="3.2" fill="none" stroke="currentColor" strokeWidth="1.1" />
            <path d="M4 0.8 A3.2 3.2 0 0 0 4 7.2 Z" fill="currentColor" />
          </svg>
          <span>{degraded}</span>
        </Box>
      )}
    </Box>
  );
}

/** The parts of the current section and, when the current part holds several kinds, those kinds. */
export default function SectionTabs() {
  const { t } = useTranslation();
  const {
    selected: { section, part, item: selectedItem },
  } = useSections();
  const getLink = useItemLink();
  const tabStatus = useTabStatus();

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
            const status = it.items.length === 1 ? tabStatus[it.items[0].name] : undefined;
            const srLabel = status ? formatTabStatusSrText(it.label, status, t) : null;
            return (
              <li key={it.name}>
                <NavLink
                  {...getLink(it.items[0])}
                  current={isCurrent && (it.items[0] === selectedItem ? 'page' : true)}
                  sx={theme => ({
                    position: 'relative',
                    display: srLabel ? 'inline-flex' : 'block',
                    alignItems: srLabel ? 'center' : undefined,
                    py: 1.25,
                    outlineOffset: '-2px !important',
                    fontSize: '0.875rem',
                    fontWeight: isCurrent ? 700 : 400,
                    '&::after': isCurrent ? currentMark(theme) : undefined,
                  })}
                >
                  {srLabel ? (
                    <>
                      <Box
                        component="span"
                        aria-hidden="true"
                        sx={{ display: 'inline-flex', alignItems: 'center' }}
                      >
                        {it.label}
                        <TabStatusBadge status={status} />
                      </Box>
                      <Box component="span" sx={visuallyHidden}>
                        {srLabel}
                      </Box>
                    </>
                  ) : (
                    it.label
                  )}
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
            const status = tabStatus[item.name];
            const srLabel = status ? formatTabStatusSrText(item.label, status, t) : null;
            return (
              <li key={item.name}>
                <NavLink
                  {...getLink(item)}
                  current={isSelected ? 'page' : false}
                  sx={theme => ({
                    position: 'relative',
                    display: srLabel ? 'inline-flex' : 'block',
                    alignItems: srLabel ? 'center' : undefined,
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
                  {srLabel ? (
                    <>
                      <Box
                        component="span"
                        aria-hidden="true"
                        sx={{ display: 'inline-flex', alignItems: 'center' }}
                      >
                        {item.label}
                        <TabStatusBadge status={status} />
                      </Box>
                      <Box component="span" sx={visuallyHidden}>
                        {srLabel}
                      </Box>
                    </>
                  ) : (
                    item.label
                  )}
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
