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

import type { SxProps, Theme } from '@mui/material/styles';
import { styled } from '@mui/material/styles';
import React from 'react';
import { Link as RouterLink } from 'react-router-dom';
import { useSelectedClusters } from '../../lib/k8s';
import { useTypedSelector } from '../../redux/hooks';
import { getSidebarItemURL } from '../Sidebar/SidebarItem';
import type { SectionItem } from './sections';

export interface NavLinkProps {
  /** Where the link goes. Addresses that start with http open in a new tab. */
  pathname: string;
  search?: string;
  /** 'page' for the link to the current page, true for one that contains it. */
  current?: 'page' | boolean;
  title?: string;
  sx?: SxProps<Theme>;
  onClick?: () => void;
  children: React.ReactNode;
}

const StyledLink = styled(RouterLink)``;
const StyledAnchor = styled('a')``;

function resolveLinkTarget(rawPathname: string, extraSearch?: string) {
  const hashIndex = rawPathname.indexOf('#');
  const hash = hashIndex === -1 ? undefined : rawPathname.slice(hashIndex);
  const withoutHash = hashIndex === -1 ? rawPathname : rawPathname.slice(0, hashIndex);

  const queryIndex = withoutHash.indexOf('?');
  const pathname = queryIndex === -1 ? withoutHash : withoutHash.slice(0, queryIndex);
  const embeddedQuery = queryIndex === -1 ? '' : withoutHash.slice(queryIndex + 1);
  const cleanExtra = extraSearch ? extraSearch.replace(/^\?/, '') : '';

  let search: string | undefined;
  if (embeddedQuery && cleanExtra) {
    const merged = new URLSearchParams(embeddedQuery);
    new URLSearchParams(cleanExtra).forEach((value, key) => {
      if (!merged.has(key)) {
        merged.set(key, value);
      }
    });
    const serialized = merged.toString();
    search = serialized ? `?${serialized}` : undefined;
  } else if (embeddedQuery) {
    search = `?${embeddedQuery}`;
  } else if (cleanExtra) {
    search = `?${cleanExtra}`;
  }

  return { pathname, search, hash };
}

/** A text link of the sections layout: quiet, and in the text color when it is the current one. */
export function NavLink({ pathname, search, current, title, sx, onClick, children }: NavLinkProps) {
  const commonProps = {
    title,
    onClick,
    'aria-current': current || undefined,
    sx: [
      (theme: Theme) => ({
        color: current ? theme.palette.text.primary : theme.palette.sidebar.color,
        textDecoration: 'none',
        whiteSpace: 'nowrap',
        '&:hover': { color: theme.palette.text.primary },
        '&:focus-visible': {
          outline: `2px solid ${theme.palette.link?.main ?? theme.palette.primary.main}`,
          outlineOffset: '2px',
        },
      }),
      ...(Array.isArray(sx) ? sx : [sx]),
    ] as SxProps<Theme>,
  };

  if (pathname.startsWith('http')) {
    return (
      <StyledAnchor href={pathname} target="_blank" rel="noopener noreferrer" {...commonProps}>
        {children}
      </StyledAnchor>
    );
  }
  return (
    <StyledLink to={resolveLinkTarget(pathname, search)} {...commonProps}>
      {children}
    </StyledLink>
  );
}

/** Returns the link properties of a menu entry, keeping the selected namespaces. */
export function useItemLink() {
  const clusters = useSelectedClusters();
  const namespaces = useTypedSelector(state => state.filter.namespaces);
  const search = namespaces.size !== 0 ? `?namespace=${[...namespaces].join('+')}` : '';

  return (item: SectionItem) => ({ pathname: getSidebarItemURL(item, clusters), search });
}
