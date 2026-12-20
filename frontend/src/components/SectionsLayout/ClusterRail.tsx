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
import Drawer from '@mui/material/Drawer';
import IconButton from '@mui/material/IconButton';
import type { Theme } from '@mui/material/styles';
import Typography from '@mui/material/Typography';
import useMediaQuery from '@mui/material/useMediaQuery';
import { useTranslation } from 'react-i18next';
import { useDispatch } from 'react-redux';
import { isElectron } from '../../helpers/isElectron';
import { useClusterPresentation } from '../../helpers/useClusterPresentation';
import { formatClusterPathParam } from '../../lib/cluster';
import { useCluster, useClustersConf, useSelectedClusters } from '../../lib/k8s';
import { createRouteURL } from '../../lib/router/createRouteURL';
import { formatShortcutKey, useShortcutKey } from '../../lib/useShortcut';
import { DefaultAppBarAction } from '../../redux/actionButtonsSlice';
import { useTypedSelector } from '../../redux/hooks';
import { AppLogo } from '../App/AppLogo';
import { processAppBarActions } from '../App/TopBar';
import CreateButton from '../common/Resource/CreateButton';
import { openGlobalSearch } from '../globalSearch/GlobalSearch';
import { AddClusterButton } from '../Sidebar/Sidebar';
import { DefaultSidebars, setWhetherSidebarOpen } from '../Sidebar/sidebarSlice';
import ThemeToggleButton from '../Sidebar/ThemeToggleButton/ThemeToggleButton';
import { useSidebarItems } from '../Sidebar/useSidebarItems';
import VersionButton from '../Sidebar/VersionButton';
import { RAIL_DRAWER_BREAKPOINT } from './breakpoints';
import { NavLink } from './NavLink';

export const railWidth = 224;
const narrowRailWidth = 176;

const linkStyle = (isCurrent: boolean) => (theme: Theme) => ({
  position: 'relative' as const,
  display: 'block',
  overflow: 'hidden',
  textOverflow: 'ellipsis',
  px: 3,
  py: 0.75,
  fontWeight: isCurrent ? 500 : 400,
  outlineOffset: '-2px !important',
  '&:hover': {
    color: theme.palette.text.primary,
    backgroundColor: theme.palette.background.muted,
  },
  ...(isCurrent && {
    '&::before': {
      content: '""',
      position: 'absolute' as const,
      left: 0,
      top: '6px',
      bottom: '6px',
      width: '3px',
      background: theme.palette.sidebar.selectedColor,
    },
  }),
});

/** The left side of the sections layout: which cluster you are in, and what belongs to the app. */
export default function ClusterRail() {
  const { t } = useTranslation(['translation', 'glossary']);
  const dispatch = useDispatch();
  const { sidebar, item: selectedItem } = useTypedSelector(state => state.sidebar.selected);
  const isVisible = useTypedSelector(state => state.sidebar.isVisible);
  const isSidebarOpen = useTypedSelector(state => state.sidebar.isSidebarOpen);
  const isSidebarOpenUserSelected = useTypedSelector(
    state => state.sidebar.isSidebarOpenUserSelected
  );
  const hideAppBar = useTypedSelector(state => state.ui.hideAppBar);
  const appBarActionsProcessors = useTypedSelector(
    state => state.actionButtons.appBarActionsProcessors
  );
  const isTemporary = useMediaQuery(`(max-width:${RAIL_DRAWER_BREAKPOINT - 0.05}px)`);
  const clusters = useClustersConf();
  const activeCluster = useCluster();
  const selectedClusters = useSelectedClusters();
  const { getLabel } = useClusterPresentation();
  const homeItem = useSidebarItems(sidebar ?? undefined).find(it => it.name === 'home');
  const searchShortcutKey = useShortcutKey('GLOBAL_SEARCH');

  if (sidebar === null || !isVisible) {
    return null;
  }

  const inCluster = sidebar !== DefaultSidebars.HOME;
  // Keep All clusters reachable unless a plugin explicitly hides the home entry.
  const showAllClusters = !homeItem?.hide;
  // Hide rail Search if TopBar is hidden or a plugin processor removed GLOBAL_SEARCH.
  const showSearch =
    !hideAppBar &&
    processAppBarActions(
      [{ id: DefaultAppBarAction.GLOBAL_SEARCH, action: true as any }],
      appBarActionsProcessors
    ).some(
      action =>
        typeof action === 'object' &&
        action !== null &&
        'id' in action &&
        action.id === DefaultAppBarAction.GLOBAL_SEARCH &&
        Boolean(action.action)
    );
  const close = () => {
    dispatch(setWhetherSidebarOpen(false));
  };

  const clusterNames = Object.keys(clusters ?? {});
  const labels = clusterNames.map(name => getLabel(name));
  const nameCounts = new Map<string, number>();
  labels.forEach(({ name }) => nameCounts.set(name, (nameCounts.get(name) ?? 0) + 1));

  const settingsCluster = activeCluster || selectedClusters[0];
  const settingsPathname =
    inCluster && settingsCluster
      ? createRouteURL('settingsCluster', { cluster: settingsCluster })
      : createRouteURL('settings');
  const isSettingsCurrent = inCluster
    ? selectedItem === 'settingsCluster'
    : selectedItem === 'settings';
  const isAllClustersCurrent = !inCluster && selectedItem === 'home';

  const content = (
    <Box
      component="nav"
      aria-label={t('translation|Navigation')}
      sx={theme => ({
        width: isTemporary ? 'min(264px, 85vw)' : railWidth,
        flexShrink: 0,
        height: '100%',
        display: 'flex',
        flexDirection: 'column',
        background: theme.palette.sidebar.background,
        borderRight: `1px solid ${theme.palette.divider}`,
        ...(!isTemporary && {
          [theme.breakpoints.between('sm', 'md')]: { width: narrowRailWidth },
        }),
      })}
      onClick={
        isTemporary
          ? event => {
              // Choosing a place closes the drawer. Buttons close it themselves if they need to.
              if ((event.target as HTMLElement).closest('a')) {
                close();
              }
            }
          : undefined
      }
    >
      <Box
        sx={{
          px: 3,
          pt: 2.5,
          pb: 2,
          overflow: 'hidden',
          flexShrink: 0,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 1,
        }}
      >
        <AppLogo />
        {isTemporary && (
          <IconButton
            size="small"
            onClick={close}
            aria-label={t('translation|Close')}
            sx={theme => ({
              color: theme.palette.sidebar.color,
              '&:hover': { color: theme.palette.text.primary },
              '&:focus-visible': {
                outline: `2px solid ${theme.palette.link?.main ?? theme.palette.primary.main}`,
                outlineOffset: '1px',
              },
            })}
          >
            <Icon icon="mdi:close" width={20} height={20} />
          </IconButton>
        )}
      </Box>
      <Typography
        component="h2"
        sx={{
          px: 3,
          pt: 1,
          pb: 1,
          fontSize: '0.75rem',
          fontWeight: 500,
          letterSpacing: '0.08em',
          textTransform: 'uppercase',
          color: 'sidebar.color',
        }}
      >
        {t('translation|Clusters')}
      </Typography>
      <Box
        component="ul"
        sx={{ listStyle: 'none', m: 0, p: 0, overflowY: 'auto', minHeight: 0, flexGrow: 1 }}
      >
        {clusterNames.map((cluster, i) => {
          const { name, secondary } = labels[i];
          const isCurrent = inCluster && selectedClusters.includes(cluster);
          return (
            <li key={cluster}>
              <NavLink
                pathname={createRouteURL('cluster', {
                  clusterPathParam: formatClusterPathParam([cluster]),
                })}
                current={isCurrent}
                title={[name, secondary].filter(Boolean).join(' · ')}
                sx={[
                  linkStyle(isCurrent),
                  theme => ({
                    fontFamily: theme.typography.h1.fontFamily,
                    fontSize: '1.125rem',
                    lineHeight: 1.35,
                    letterSpacing: '-0.01em',
                  }),
                ]}
              >
                {name}
                {/* Two clusters can share a name, and then only this tells them apart. */}
                {secondary && nameCounts.get(name)! > 1 && (
                  <Box
                    component="span"
                    sx={theme => ({
                      display: 'block',
                      fontFamily: theme.typography.fontFamily,
                      fontSize: '0.75rem',
                      fontWeight: 400,
                      color: theme.palette.sidebar.color,
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                    })}
                  >
                    {secondary}
                  </Box>
                )}
              </NavLink>
            </li>
          );
        })}
      </Box>
      <Box
        sx={{
          mt: 'auto',
          pt: 1.5,
          pb: 1.5,
          flexShrink: 0,
          borderTop: '1px solid',
          borderColor: 'divider',
        }}
      >
        {showAllClusters && (
          <NavLink
            pathname="/"
            current={isAllClustersCurrent ? 'page' : false}
            sx={[linkStyle(isAllClustersCurrent), { fontSize: '0.875rem' }]}
          >
            {t('translation|All clusters')}
          </NavLink>
        )}
        {showSearch && (
          <Box
            component="button"
            type="button"
            onClick={event => {
              const trigger = event.currentTarget;
              if (isTemporary) {
                close();
              }
              openGlobalSearch(isTemporary ? null : trigger);
            }}
            sx={theme => ({
              appearance: 'none',
              border: 0,
              background: 'transparent',
              width: '100%',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 1,
              px: 3,
              py: 0.75,
              fontFamily: theme.typography.fontFamily,
              fontSize: '0.875rem',
              fontWeight: 400,
              lineHeight: 1.43,
              textAlign: 'left',
              color: theme.palette.sidebar.color,
              cursor: 'pointer',
              '&:hover': {
                color: theme.palette.text.primary,
                backgroundColor: theme.palette.background.muted,
              },
              '&:focus-visible': {
                outline: `2px solid ${theme.palette.link?.main ?? theme.palette.primary.main}`,
                outlineOffset: '-2px',
              },
            })}
          >
            <span>{t('translation|Search')}</span>
            <Box
              component="kbd"
              aria-hidden="true"
              sx={theme => ({
                fontFamily: 'monospace',
                fontSize: '0.75rem',
                lineHeight: 1.3,
                color: theme.palette.navbar.searchHint,
                border: `1px solid ${theme.palette.divider}`,
                borderRadius: '2px',
                px: 0.75,
                minWidth: '22px',
                textAlign: 'center',
              })}
            >
              {formatShortcutKey(searchShortcutKey)}
            </Box>
          </Box>
        )}
        <NavLink
          pathname={settingsPathname}
          current={isSettingsCurrent ? 'page' : false}
          sx={[linkStyle(isSettingsCurrent), { fontSize: '0.875rem' }]}
        >
          {t('translation|Settings')}
        </NavLink>
        {inCluster && (
          <Box
            sx={{
              px: 3,
              pt: 1.5,
              pb: 0.5,
              '& .MuiButton-root': {
                width: '100%',
                py: 0.75,
                fontSize: '0.8125rem',
                fontWeight: 500,
                borderRadius: '2px',
                boxShadow: 'none',
              },
            }}
          >
            <CreateButton isNarrow={false} onClickExtra={isTemporary ? close : undefined} />
          </Box>
        )}
        {!inCluster && isElectron() && (
          <Box
            sx={theme => ({
              px: 3,
              pt: 1.25,
              '& .MuiBox-root': { pb: 0 },
              '& .MuiButton-root, & .MuiIconButton-root': {
                color: theme.palette.sidebar.color,
              },
              '& .MuiButton-root': {
                width: '100%',
                justifyContent: 'flex-start',
                px: 0,
                fontSize: '0.875rem',
              },
            })}
          >
            <AddClusterButton />
          </Box>
        )}
        <Box
          sx={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            px: 2.5,
            pt: 1,
            gap: 1,
            '& .MuiButton-root': {
              fontSize: '0.75rem',
              minWidth: 0,
              px: 0.5,
            },
          }}
        >
          <Box sx={{ minWidth: 0, overflow: 'hidden' }}>{inCluster && <VersionButton />}</Box>
          <ThemeToggleButton />
        </Box>
      </Box>
    </Box>
  );

  if (isTemporary) {
    return (
      <Drawer
        open={Boolean(isSidebarOpen && isSidebarOpenUserSelected)}
        onClose={close}
        ModalProps={{ keepMounted: false }}
        sx={{ zIndex: theme => theme.zIndex.drawer + 2 }}
      >
        {content}
      </Drawer>
    );
  }
  return content;
}
