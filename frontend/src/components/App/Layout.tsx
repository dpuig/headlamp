/*
 * Copyright 2025 The Kubernetes Authors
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

import { Typography } from '@mui/material';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Container from '@mui/material/Container';
import CssBaseline from '@mui/material/CssBaseline';
import Link from '@mui/material/Link';
import { styled } from '@mui/material/styles';
import useMediaQuery from '@mui/material/useMediaQuery';
import { useQuery } from '@tanstack/react-query';
import { useEffect, useRef } from 'react';
import { Trans, useTranslation } from 'react-i18next';
import { useDispatch } from 'react-redux';
import { useLocation } from 'react-router-dom';
import {
  getTrustedBackstageOrigins,
  setupBackstageMessageReceiver,
} from '../../helpers/backstageMessageReceiver';
import { isBackstage } from '../../helpers/isBackstage';
import { getCluster } from '../../lib/cluster';
import { getSelectedClusters } from '../../lib/cluster';
import { useCluster, useClustersConf, useSelectedClusters } from '../../lib/k8s';
import { getSavedNamespaces } from '../../lib/storage';
import { getUserSelectedThemeName } from '../../lib/themes';
import { setNamespaceFilter } from '../../redux/filterSlice';
import { useTypedSelector } from '../../redux/hooks';
import { useUIPanelsGroupedBySide } from '../../redux/uiSlice';
import { useClusterDefinedSettings } from '../../settings/fetchClusterSettings';
import { useSetting } from '../../settings/useAdminSettings';
import { ActivitiesRenderer } from '../activity/Activity';
import { ErrorPage, Loader } from '../common';
import ActionsNotifier from '../common/ActionsNotifier';
import AlertNotification from '../common/AlertNotification';
import DetailsDrawer from '../common/Resource/DetailsDrawer';
import { RAIL_DRAWER_BREAKPOINT } from '../SectionsLayout/breakpoints';
import ClusterRail from '../SectionsLayout/ClusterRail';
import SectionNav from '../SectionsLayout/SectionNav';
import SectionTabs from '../SectionsLayout/SectionTabs';
import { TabStatusProvider } from '../SectionsLayout/TabStatus';
import Sidebar, { NavigationTabs } from '../Sidebar';
import AllowedNamespacesSelectorGate from './AllowedNamespacesSelectorGate';
import ClusterLayout from './ClusterLayout';
import { ClusterPreOpenStatus } from './ClusterPreOpenGate';
import { fetchClusterConfig } from './fetchClusterConfig';
import ResourceShortcuts from './ResourceShortcuts';
import RouteSwitcher from './RouteSwitcher';
import ShortcutsSettings from './Settings/ShortcutsSettings';
import {
  applyAdminTheme,
  applyBackendThemeConfig,
  useAppThemes,
  useCurrentAppTheme,
} from './themeSlice';
import TopBar from './TopBar';
import { useClusterPreOpen } from './useClusterPreOpen';
import VersionDialog from './VersionDialog';

export interface LayoutProps {}

const CLUSTER_FETCH_INTERVAL = 10 * 1000; // ms

function ClusterNotFoundPopup({ cluster }: { cluster?: string }) {
  const problemCluster = cluster || getCluster();
  const { t } = useTranslation();

  return (
    <Box
      display={'flex'}
      justifyContent="center"
      sx={{
        position: 'absolute',
        color: 'common.white',
        textAlign: 'center',
      }}
      bgcolor={'error.main'}
      zIndex={1400}
      width={'100%'}
      p={0.5}
      alignItems="center"
    >
      <Box p={0.5}>
        {t(`Something went wrong with cluster {{ cluster }}`, { cluster: problemCluster })}
      </Box>
      <Button variant="contained" size="small" href={window.desktopApi ? '#' : '/'}>
        {t('Choose another cluster')}
      </Button>
    </Box>
  );
}
const Div = styled('div')``;
const Main = styled('main')``;

declare global {
  interface Window {
    clusterConfigFetchHandler: number;
  }
}

const disableBackendLoader = true;

export function initialSettingsPreparationTarget(
  settingsCluster: string | null,
  settingsTargetLoading: boolean,
  allClusters: ReturnType<typeof useClustersConf>
): string[] | undefined {
  return settingsTargetLoading && settingsCluster && !allClusters?.[settingsCluster]
    ? [settingsCluster]
    : undefined;
}

export default function Layout({}: LayoutProps) {
  const arePluginsLoaded = useTypedSelector(state => state.plugins.loaded);
  const isThemeConfigReady = useTypedSelector(state => state.theme.backendConfigReady);
  const dispatch = useDispatch();
  const clusters = useTypedSelector(state => state.config.clusters);
  const isFullWidth = useTypedSelector(state => state.ui.isFullWidth);
  const { t } = useTranslation();
  const allClusters = useClustersConf();
  const { pathname, search } = useLocation();
  const settingsCluster =
    pathname.endsWith('/settings/cluster') && new URLSearchParams(search).get('c')
      ? new URLSearchParams(search).get('c')
      : null;
  const backendClustersLoading = useTypedSelector(state => state.config.clusters === null);
  // Browser-stored clusters load after the server configuration. A cluster joining later
  // could make a mounted route wait for namespace discovery again and lose its state.
  const areStatelessClustersLoading = useTypedSelector(
    state => state.config.isDynamicClusterEnabled && state.config.statelessClusters === null
  );
  const settingsTargetLoading =
    !!settingsCluster && (backendClustersLoading || areStatelessClustersLoading);
  const statelessConfigError = useTypedSelector(state => state.config.statelessConfigError);

  useClusterDefinedSettings();

  // Bridge the admin theme to the active theme state. CLI forceTheme has
  // precedence and is applied via applyBackendThemeConfig. A restricted admin
  // theme always applies; otherwise the user's own pick wins and the admin
  // theme is only the default.
  const adminTheme = useSetting<string>('theme');
  const appThemes = useAppThemes();
  const isCompactSections = useMediaQuery(`(max-width:${RAIL_DRAWER_BREAKPOINT - 0.05}px)`);
  const hasSections = useCurrentAppTheme().layout === 'sections';
  const mainRef = useRef<HTMLElement>(null);
  const forceTheme = useTypedSelector(state => state.config.forceTheme);
  useEffect(() => {
    if (forceTheme) {
      return;
    }
    const restricted = adminTheme.disabled || adminTheme.hidden;
    const target = restricted
      ? adminTheme.value
      : getUserSelectedThemeName(appThemes) ?? adminTheme.value;
    if (target) {
      dispatch(applyAdminTheme(target));
    }
    // appThemes is read only for the user's pick; theme registration alone must
    // not re-apply the admin theme over what the user is looking at.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [adminTheme.value, adminTheme.disabled, adminTheme.hidden, forceTheme, dispatch]);

  /** This fetches the cluster config from the backend and updates the redux store on an interval.
   * When stateless clusters are enabled, it also fetches the stateless cluster config from the
   * indexDB and then sends the backend to parse it and then updates the parsed value into redux
   * store on an interval.
   * */
  const {
    data: config,
    isLoading,
    error,
  } = useQuery({
    queryKey: ['cluster-fetch'],
    queryFn: () => fetchClusterConfig(dispatch),
    retry: false,
    refetchInterval: disableBackendLoader
      ? CLUSTER_FETCH_INTERVAL
      : query => (query.state.status === 'error' ? false : CLUSTER_FETCH_INTERVAL),
  });

  // Remove splash screen styles from the body
  // that are added in frontend/index.html
  useEffect(() => {
    document.body.removeAttribute('style');
  }, []);

  useEffect(() => {
    if (error && !isThemeConfigReady) {
      dispatch(applyBackendThemeConfig({}));
    }
  }, [dispatch, error, isThemeConfigReady]);

  const cluster = useCluster();
  const preOpen = useClusterPreOpen(
    initialSettingsPreparationTarget(settingsCluster, settingsTargetLoading, allClusters)
  );
  useEffect(() => {
    if (cluster) {
      const saved = getSavedNamespaces(cluster);
      dispatch(setNamespaceFilter(saved));
    }
  }, [cluster, dispatch]);

  const backstageOrigin = useTypedSelector(state => state.config.backstageOrigin);
  const notifiedBackstageOriginsRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    if (isBackstage()) {
      return setupBackstageMessageReceiver();
    }
  }, []);

  useEffect(() => {
    if (isBackstage()) {
      // Only announce readiness to configured, trusted Backstage origins.
      getTrustedBackstageOrigins(backstageOrigin).forEach(origin => {
        if (!notifiedBackstageOriginsRef.current.has(origin)) {
          notifiedBackstageOriginsRef.current.add(origin);
          window.parent.postMessage({ type: 'HEADLAMP_READY' }, origin);
        }
      });
    }
  }, [backstageOrigin]);

  const selectedClusters = useSelectedClusters();
  const clustersToResolve = [...new Set([cluster || '', ...selectedClusters].filter(Boolean))];

  const urlClusters = getSelectedClusters();
  const clustersNotInURL =
    allClusters && urlClusters.length !== 0
      ? urlClusters.filter(clusterName => !Object.keys(allClusters).includes(clusterName))
      : [];
  const containerProps = isFullWidth
    ? ({ maxWidth: false, disableGutters: true } as const)
    : ({ maxWidth: 'xl' } as const);
  const MAXIMUM_NUM_ALERTS = 2;

  const panels = useUIPanelsGroupedBySide();

  if (!arePluginsLoaded || !isThemeConfigReady) {
    return <Loader title={t('Loading')} color="inherit" style={{ color: 'GrayText' }} />;
  }

  // Selector-dependent routes stay unmounted until cluster configuration
  // arrives. A failed initial fetch never sets it, so report the failure
  // instead of loading indefinitely; the periodic refetch can still recover.
  if (
    allClusters === null ||
    (areStatelessClustersLoading && (!!cluster || !statelessConfigError))
  ) {
    const preparationTarget = cluster ?? settingsCluster;
    if (preparationTarget && preOpen.isError) {
      return <ClusterPreOpenStatus cluster={preparationTarget} preOpen={preOpen} />;
    }
    if (allClusters === null && error) {
      return <ErrorPage message={<Trans>Failed to connect to the backend</Trans>} error={error} />;
    }
    return <Loader title={t('Loading')} color="inherit" style={{ color: 'GrayText' }} />;
  }

  if (!disableBackendLoader) {
    if (error && !config) {
      return <ErrorPage message={<Trans>Failed to connect to the backend</Trans>} error={error} />;
    }

    if (isLoading) {
      return (
        <Box
          sx={{
            position: 'fixed',
            top: 0,
            left: 0,
            width: '100dvw',
            height: '100dvh',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            gap: 2,
            animation: 'loader-appear',
            animationFillMode: 'both',
            animationDelay: '2s',
            animationDuration: '0.3s',

            '@keyframes loader-appear': {
              from: { opacity: 0 },
              to: { opacity: 1 },
            },
          }}
        >
          <Loader title={t('Connecting to backend...')} />
          <Typography>{t('Connecting to backend...')}</Typography>
        </Box>
      );
    }
  }

  const page = (
    <Box
      sx={{
        display: 'grid',
        overflow: 'hidden',
        flexGrow: 1,
        position: 'relative',
        gridTemplateRows: '1fr min-content',
        gridTemplateColumns: 'min-content 1fr',
      }}
    >
      {!hasSections && <Sidebar />}
      <Main
        ref={mainRef}
        id="main"
        tabIndex={hasSections ? -1 : undefined}
        sx={{
          overflow: 'auto',
          position: 'relative',
          minHeight: 0,
          gridColumn: '2 / 3',
          gridRow: '1 / 2',
          ...(hasSections ? { '&:focus': { outline: 'none' } } : {}),
        }}
      >
        <AlertNotification />
        {clustersNotInURL.slice(0, MAXIMUM_NUM_ALERTS).map(clusterName => (
          <ClusterNotFoundPopup key={clusterName} cluster={clusterName} />
        ))}
        <Box sx={{ height: '100%' }}>
          <Div />
          <Container {...containerProps} sx={{ height: '100%' }}>
            {!hasSections && <NavigationTabs />}
            {/* The key only derives from the URL, never from cluster
                      configuration, so config arriving does not remount routes. */}
            <AllowedNamespacesSelectorGate
              key={JSON.stringify([pathname, [...clustersToResolve].sort()])}
            >
              <RouteSwitcher
                requiresToken={() => {
                  const clusterName = getCluster() || '';
                  const cluster = clusters ? clusters[clusterName] : undefined;
                  return cluster?.useToken === undefined || cluster?.useToken;
                }}
              />
            </AllowedNamespacesSelectorGate>
          </Container>
        </Box>
      </Main>
      <ActivitiesRenderer />
      <DetailsDrawer />
    </Box>
  );

  const skipLinkBaseSx = {
    border: 0,
    clip: 'rect(0 0 0 0)',
    height: '1px',
    margin: -1,
    overflow: 'hidden',
    padding: 0,
    position: 'absolute',
    whiteSpace: 'nowrap',
    width: '1px',
  } as const;

  return (
    <>
      <Link
        href="#main"
        onClick={
          hasSections
            ? event => {
                // Built pages carry <base href="./">, so a native #main jump navigates to /#main.
                event.preventDefault();
                mainRef.current?.focus();
              }
            : undefined
        }
        sx={
          hasSections
            ? theme => ({
                ...skipLinkBaseSx,
                '&:focus, &:focus-visible': {
                  clip: 'auto',
                  height: 'auto',
                  width: 'auto',
                  margin: 0,
                  top: 8,
                  left: 8,
                  px: 1.5,
                  py: 0.75,
                  zIndex: theme.zIndex.modal + 1,
                  backgroundColor: theme.palette.primary.main,
                  color: theme.palette.primary.contrastText,
                  textDecoration: 'none',
                  borderRadius: '2px',
                  outline: `2px solid ${theme.palette.link?.main ?? theme.palette.primary.main}`,
                  outlineOffset: '2px',
                },
              })
            : skipLinkBaseSx
        }
      >
        {t('Skip to main content')}
      </Link>
      <VersionDialog />
      <ShortcutsSettings />
      <ResourceShortcuts />
      <CssBaseline enableColorScheme />
      <ActionsNotifier />
      <ClusterLayout panels={panels} clustersToResolve={clustersToResolve}>
        {hasSections ? (
          <Box sx={{ display: 'flex', flexGrow: 1, minHeight: 0 }}>
            <ClusterRail />
            <Box sx={{ display: 'flex', flexDirection: 'column', flexGrow: 1, minWidth: 0 }}>
              <TopBar sectionsLayout navigation={isCompactSections ? undefined : <SectionNav />} />
              {isCompactSections && (
                <Box
                  sx={theme => ({
                    px: 2,
                    borderBottom: '1px solid',
                    borderColor: 'divider',
                    backgroundColor: theme.palette.navbar.background,
                    flexShrink: 0,
                  })}
                >
                  <SectionNav />
                </Box>
              )}
              <TabStatusProvider>
                <SectionTabs />
                {page}
              </TabStatusProvider>
            </Box>
          </Box>
        ) : (
          <>
            <TopBar />
            {page}
          </>
        )}
      </ClusterLayout>
    </>
  );
}
