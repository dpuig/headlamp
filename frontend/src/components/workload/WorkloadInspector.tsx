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
import Button from '@mui/material/Button';
import IconButton from '@mui/material/IconButton';
import MuiLink from '@mui/material/Link';
import Menu from '@mui/material/Menu';
import MenuItem from '@mui/material/MenuItem';
import { useTheme } from '@mui/material/styles';
import Typography from '@mui/material/Typography';
import { useQueries } from '@tanstack/react-query';
import { type KeyboardEvent, type RefObject, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link as RouterLink } from 'react-router-dom';
import { getCluster } from '../../lib/cluster';
import type Pod from '../../lib/k8s/pod';
import type { Workload, WorkloadHealthCategory } from '../../lib/k8s/Workload';
import { getWorkloadHealth, type WorkloadHealth } from '../../lib/k8s/workloadHealth';
import { timeAgo } from '../../lib/util';
import { useTypedSelector } from '../../redux/hooks';
import ObjectEventList from '../common/ObjectEventList';
import DeleteButton from '../common/Resource/DeleteButton';
import EditButton from '../common/Resource/EditButton';
import EditorDialog from '../common/Resource/EditorDialog';
import { LOGGABLE_WORKLOAD_KINDS, WorkloadLogs } from '../common/Resource/LogsButton';
import { DetailsHeaderActionsContext } from '../common/Resource/MainInfoSection/MainInfoSectionHeader';
import { isRestartableResource, RestartButton } from '../common/Resource/RestartButton';
import { isRollbackableResource, RollbackButton } from '../common/Resource/RollbackButton';
import ScaleButton from '../common/Resource/ScaleButton';
import { KubeObjectDetails } from '../resourceMap/details/KubeNodeDetails';

const SELECTION_SETTLE_MS = 250;

export type InspectorTab = 'logs' | 'yaml' | 'events' | 'details';

export interface WorkloadInspectorProps {
  item: Workload;
  health: WorkloadHealth;
  pods?: Pod[];
  podsWereRead?: boolean;
  multiCluster?: boolean;
  isDeleted?: boolean;
  showBack?: boolean;
  onClose: () => void;
  headingRef?: RefObject<HTMLHeadingElement | null>;
}

export function formatStatusParts(
  item: Workload,
  health: WorkloadHealth,
  t: (key: string) => string
): { ratio: string; label: string; text: string } {
  const ratio =
    health.ready !== undefined && health.total !== undefined
      ? `${health.ready}/${health.total}`
      : '';

  let label = '';
  switch (health.category) {
    case 'failed':
      label = health.reason || t('translation|Failed');
      break;
    case 'degraded':
      label = health.reason || t('translation|Partial');
      break;
    case 'transitional':
      if (health.change === 'updating') label = t('translation|Updating');
      else if (health.change === 'ending') label = t('translation|Ending');
      else if (health.change === 'running') label = t('translation|Running');
      else label = t('translation|Starting');
      break;
    case 'suspended':
      label = t('translation|Suspended');
      break;
    case 'healthy':
      if (!ratio) {
        label = item.kind === 'Job' ? t('translation|Complete') : t('translation|Healthy');
      }
      break;
  }

  return { ratio, label, text: [ratio, label].filter(Boolean).join(' ') };
}

export function HealthMark({ category }: { category: WorkloadHealthCategory }) {
  if (category === 'failed') {
    return (
      <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true" style={{ flexShrink: 0 }}>
        <polygon points="5,1 9,5 5,9 1,5" fill="currentColor" />
      </svg>
    );
  }
  if (category === 'degraded') {
    return (
      <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true" style={{ flexShrink: 0 }}>
        <circle cx="5" cy="5" r="4" fill="none" stroke="currentColor" strokeWidth="1.25" />
        <path d="M5 1 A4 4 0 0 0 5 9 Z" fill="currentColor" />
      </svg>
    );
  }
  if (category === 'transitional') {
    return (
      <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true" style={{ flexShrink: 0 }}>
        <circle
          cx="5"
          cy="5"
          r="4"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.25"
          strokeDasharray="2.2 1.8"
        />
      </svg>
    );
  }
  return null;
}

function getInitialTab(health: WorkloadHealth, hasLogs: boolean): InspectorTab {
  if (health.category === 'failed' || health.category === 'degraded') {
    return hasLogs ? 'logs' : 'events';
  }
  if (health.category === 'transitional') {
    return 'events';
  }
  return 'details';
}

function pickInitialPodName(pods?: Pod[]): string | undefined {
  if (!pods || pods.length === 0) return undefined;
  let startingPod: string | undefined;
  for (const pod of pods) {
    const { category } = getWorkloadHealth(pod);
    if (category === 'failed' || category === 'degraded') {
      return pod.metadata.name;
    }
    if (category === 'transitional' && !startingPod) {
      startingPod = pod.metadata.name;
    }
  }
  return startingPod;
}

function summarizePods(pods?: Pod[]): { node?: string; restarts?: number } {
  if (!pods || pods.length === 0) return {};
  const nodes = [...new Set(pods.map(p => p.spec?.nodeName).filter(Boolean) as string[])];
  const node =
    nodes.length === 0
      ? undefined
      : nodes.length === 1
      ? nodes[0]
      : `${nodes[0]} (+${nodes.length - 1})`;

  let restarts = 0;
  for (const pod of pods) {
    for (const cs of pod.status?.initContainerStatuses ?? []) {
      restarts += cs.restartCount ?? 0;
    }
    for (const cs of pod.status?.containerStatuses ?? []) {
      restarts += cs.restartCount ?? 0;
    }
  }
  return { node, restarts };
}

function AuthPrefetchSibling({
  queries,
}: {
  queries: Array<{
    enabled: boolean;
    queryKey: readonly unknown[];
    queryFn: () => Promise<any>;
    retry: boolean;
  }>;
}) {
  useQueries({ queries });
  return null;
}

export default function WorkloadInspector({
  item,
  health,
  pods,
  podsWereRead = true,
  multiCluster = false,
  isDeleted = false,
  showBack = false,
  onClose,
  headingRef,
}: WorkloadInspectorProps) {
  const { t } = useTranslation(['translation', 'glossary']);
  const theme = useTheme();
  const focusRingColor =
    theme.palette.link?.color ?? theme.palette.link?.main ?? theme.palette.primary.main;

  const uid = item.metadata.uid ?? `${item.kind}/${item.metadata.namespace}/${item.metadata.name}`;
  const hasLogs = LOGGABLE_WORKLOAD_KINDS.has(item.kind);

  const tabs = useMemo<InspectorTab[]>(
    () => (hasLogs ? ['logs', 'yaml', 'events', 'details'] : ['yaml', 'events', 'details']),
    [hasLogs]
  );

  // Pick initial tab once per selected uid; never change tabs when health changes for the same item.
  const [tabState, setTabState] = useState<{ uid: string; tab: InspectorTab }>(() => ({
    uid,
    tab: getInitialTab(health, hasLogs),
  }));

  const currentTab: InspectorTab = isDeleted
    ? 'yaml'
    : tabState.uid === uid
    ? tabState.tab
    : getInitialTab(health, hasLogs);

  useEffect(() => {
    if (tabState.uid !== uid) {
      setTabState({ uid, tab: getInitialTab(health, hasLogs) });
    }
    // Intentionally keyed on uid/hasLogs only so a state change on the same item never switches tabs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [uid, hasLogs]);

  // Debounce network-backed tab mounting by 250 ms so quick ArrowDown navigation does not storm logs/APIs.
  const [settledUid, setSettledUid] = useState<string | null>(null);
  useEffect(() => {
    setSettledUid(prev => (prev === uid ? prev : null));
    const timer = window.setTimeout(() => setSettledUid(uid), SELECTION_SETTLE_MS);
    return () => window.clearTimeout(timer);
  }, [uid]);

  const tabRefs = useRef<Record<string, HTMLButtonElement | null>>({});

  const { ratio, label } = formatStatusParts(item, health, t);
  const statusColor = isDeleted
    ? theme.palette.error.main
    : health.category === 'failed'
    ? theme.palette.error.main
    : health.category === 'degraded'
    ? theme.palette.warning.main
    : theme.palette.text.secondary;

  const podSummary = useMemo(() => (podsWereRead ? summarizePods(pods) : {}), [pods, podsWereRead]);
  const initialPodName = useMemo(() => pickInitialPodName(pods), [pods]);

  const detailsUrl = useMemo(() => {
    try {
      return typeof item.getDetailsLink === 'function' ? item.getDetailsLink() : '';
    } catch {
      return '';
    }
  }, [item]);

  const ageText = item.metadata.creationTimestamp
    ? timeAgo(item.metadata.creationTimestamp, { format: 'mini' })
    : undefined;

  const metaFields: Array<{ key: string; label: string; value: string }> = [];
  if (item.metadata.namespace) {
    metaFields.push({
      key: 'namespace',
      label: t('glossary|Namespace'),
      value: item.metadata.namespace,
    });
  }
  if (multiCluster && item.cluster) {
    metaFields.push({
      key: 'cluster',
      label: t('glossary|Cluster'),
      value: item.cluster,
    });
  }
  if (podSummary.node) {
    metaFields.push({
      key: 'node',
      label: t('glossary|Node'),
      value: podSummary.node,
    });
  }
  if (podSummary.restarts !== undefined) {
    metaFields.push({
      key: 'restarts',
      label: t('translation|Restarts'),
      value: String(podSummary.restarts),
    });
  }
  if (ageText) {
    metaFields.push({
      key: 'age',
      label: t('translation|Age'),
      value: ageText,
    });
  }

  const tabLabels: Record<InspectorTab, string> = {
    logs: t('translation|Logs'),
    yaml: t('translation|YAML'),
    events: t('glossary|Events'),
    details: t('translation|Details'),
  };

  function handleTabKeyDown(event: KeyboardEvent<HTMLButtonElement>, tab: InspectorTab) {
    const enabledTabs = isDeleted ? (['yaml'] as InspectorTab[]) : tabs;
    const currentIndex = enabledTabs.indexOf(tab);
    if (currentIndex === -1) return;

    let nextIndex: number | null = null;
    if (event.key === 'ArrowRight') nextIndex = (currentIndex + 1) % enabledTabs.length;
    else if (event.key === 'ArrowLeft')
      nextIndex = (currentIndex - 1 + enabledTabs.length) % enabledTabs.length;
    else if (event.key === 'Home') nextIndex = 0;
    else if (event.key === 'End') nextIndex = enabledTabs.length - 1;

    if (nextIndex !== null) {
      event.preventDefault();
      const nextTab = enabledTabs[nextIndex];
      setTabState({ uid, tab: nextTab });
      tabRefs.current[nextTab]?.focus();
    }
  }

  const isSettled = settledUid === uid;
  const tabPanelId = `workload-inspector-panel-${currentTab}`;

  const canRestart = isRestartableResource(item);
  const canScale = Boolean((item as { isScalable?: boolean }).isScalable);
  const canRollback = isRollbackableResource(item);

  const itemClass = item._class?.();
  const itemName = item.getName?.();
  const itemNamespace = item.getNamespace?.();
  const cluster = item.cluster ?? getCluster();
  const apiName = itemClass?.apiName || `${item.kind.toLowerCase()}s`;

  type AuthKey = 'restart' | 'scale' | 'update' | 'delete';
  const authChecks = useMemo(() => {
    const checks: Array<{ key: AuthKey; verb: string; subresource?: string }> = [];
    if (canRestart) checks.push({ key: 'restart', verb: 'patch' });
    if (canScale) checks.push({ key: 'scale', verb: 'patch', subresource: 'scale' });
    // RollbackButton and EditButton both authorize with verb "update", so one SSAR covers both.
    checks.push({ key: 'update', verb: 'update' });
    checks.push({ key: 'delete', verb: 'delete' });
    return checks;
  }, [canRestart, canScale]);

  const authQueryOptions = useMemo(
    () =>
      authChecks.map(({ verb, subresource }) => ({
        enabled: isSettled && !isDeleted,
        // Must stay in sync with AuthVisible.tsx's queryKey so React Query deduplicates to one SSAR;
        // if AuthVisible changes its key shape, authorization checks would run twice.
        queryKey: [
          'authVisible',
          itemName,
          itemClass?.apiName,
          itemClass?.apiVersion,
          verb,
          subresource,
          undefined,
          itemNamespace,
          cluster,
        ] as const,
        queryFn: async () => {
          try {
            return await item.getAuthorization(verb, { subresource }, cluster ?? undefined);
          } catch {
            // If the authorization check fails, leave the button usable so the server decides.
            return { status: { allowed: true }, _checkFailed: true };
          }
        },
        retry: false,
      })),
    [authChecks, isSettled, isDeleted, itemName, itemClass, itemNamespace, cluster, item]
  );

  const authResults = useQueries({ queries: authQueryOptions });

  type ActionAuthState = 'pending' | 'allowed' | 'denied';
  const authStateMap = useMemo(() => {
    const map: Record<AuthKey, ActionAuthState> = {
      restart: 'pending',
      scale: 'pending',
      update: 'pending',
      delete: 'pending',
    };
    authChecks.forEach((check, idx) => {
      const res = authResults[idx];
      if (!isSettled || !res || res.isPending) {
        map[check.key] = 'pending';
      } else if (res.data?.status?.allowed === false) {
        map[check.key] = 'denied';
      } else {
        map[check.key] = 'allowed';
      }
    });
    return map;
  }, [authChecks, authResults, isSettled]);

  const formatRefusalReason = (verb: string, subresource?: string) => {
    const resource = subresource ? `${apiName}/${subresource}` : apiName;
    if (itemNamespace) {
      return t('translation|Needs {{ verb }} on {{ resource }} in {{ namespace }}', {
        verb,
        resource,
        namespace: itemNamespace,
      });
    }
    return t('translation|Needs {{ verb }} on {{ resource }}', { verb, resource });
  };

  const [moreAnchorEl, setMoreAnchorEl] = useState<HTMLElement | null>(null);
  const moreButtonRef = useRef<HTMLButtonElement | null>(null);
  const restartHostRef = useRef<HTMLSpanElement | null>(null);
  const scaleHostRef = useRef<HTMLSpanElement | null>(null);
  const deleteHostRef = useRef<HTMLSpanElement | null>(null);
  const editHostRef = useRef<HTMLSpanElement | null>(null);
  const rollbackHostRef = useRef<HTMLSpanElement | null>(null);

  // Track full-size Activities launched from this inspector (Edit YAML, Expand in Logs)
  // so closing the Activity returns focus to the button that opened it.
  const openActivityKey = useTypedSelector(state =>
    Object.values(state.activity?.activities ?? {})
      .filter(activity => !activity.minimized)
      .map(activity => activity.id)
      .sort()
      .join('\n')
  );
  const prevOpenActivityIdsRef = useRef<Set<string>>(
    new Set(openActivityKey ? openActivityKey.split('\n') : [])
  );
  const pendingActivityFocusRef = useRef<{ el: HTMLElement | null; prefix: string } | null>(null);
  const trackedActivityFocusRef = useRef<{ activityId: string; el: HTMLElement | null } | null>(
    null
  );

  useEffect(() => {
    const currentIds = new Set(openActivityKey ? openActivityKey.split('\n') : []);
    const prevIds = prevOpenActivityIdsRef.current;

    const pending = pendingActivityFocusRef.current;
    if (pending) {
      const newlyOpened = [...currentIds].find(
        id => !prevIds.has(id) && id.startsWith(pending.prefix)
      );
      if (newlyOpened) {
        trackedActivityFocusRef.current = { activityId: newlyOpened, el: pending.el };
        pendingActivityFocusRef.current = null;
      }
    }

    const tracked = trackedActivityFocusRef.current;
    if (tracked && !currentIds.has(tracked.activityId)) {
      trackedActivityFocusRef.current = null;
      const target = tracked.el;
      if (target) {
        const restoreFocus = () => {
          if (
            target.isConnected &&
            (!document.activeElement ||
              document.activeElement === document.body ||
              document.activeElement === document.documentElement)
          ) {
            target.focus({ preventScroll: true });
          }
        };
        restoreFocus();
        window.requestAnimationFrame(restoreFocus);
      }
    }

    prevOpenActivityIdsRef.current = currentIds;
  }, [openActivityKey]);

  useEffect(() => {
    setMoreAnchorEl(null);
    pendingActivityFocusRef.current = null;
    trackedActivityFocusRef.current = null;
  }, [uid, isDeleted]);

  const triggerHiddenButton = (hostRef: RefObject<HTMLSpanElement | null>) => {
    hostRef.current?.querySelector<HTMLButtonElement>('button')?.click();
  };

  const lockIcon = (
    <svg
      width="11"
      height="11"
      viewBox="0 0 12 12"
      fill="none"
      aria-hidden="true"
      style={{ flexShrink: 0 }}
    >
      <rect
        x="2.25"
        y="5.5"
        width="7.5"
        height="5.25"
        rx="1"
        stroke="currentColor"
        strokeWidth="1.2"
      />
      <path
        d="M4 5.5V4a2 2 0 0 1 4 0v1.5"
        stroke="currentColor"
        strokeWidth="1.2"
        strokeLinecap="round"
      />
    </svg>
  );

  const primaryActions: Array<{
    key: 'restart' | 'scale' | 'delete';
    label: string;
    state: ActionAuthState;
    reason: string;
    reasonId: string;
    destructive?: boolean;
    onClick: () => void;
  }> = [];

  if (canRestart) {
    primaryActions.push({
      key: 'restart',
      label: t('translation|Restart'),
      state: authStateMap.restart,
      reason: formatRefusalReason('patch'),
      reasonId: `workload-inspector-reason-restart-${uid}`,
      onClick: () => triggerHiddenButton(restartHostRef),
    });
  }
  if (canScale) {
    primaryActions.push({
      key: 'scale',
      label: t('translation|Scale'),
      state: authStateMap.scale,
      reason: formatRefusalReason('patch', 'scale'),
      reasonId: `workload-inspector-reason-scale-${uid}`,
      onClick: () => triggerHiddenButton(scaleHostRef),
    });
  }
  primaryActions.push({
    key: 'delete',
    label: t('translation|Delete'),
    state: authStateMap.delete,
    reason: formatRefusalReason('delete'),
    reasonId: `workload-inspector-reason-delete-${uid}`,
    destructive: true,
    onClick: () => triggerHiddenButton(deleteHostRef),
  });

  const deniedPrimaryActions = primaryActions.filter(a => a.state === 'denied');
  const updateState = authStateMap.update;
  const updateReason = formatRefusalReason('update');
  const editReasonId = `workload-inspector-reason-edit-${uid}`;
  const rollbackReasonId = `workload-inspector-reason-rollback-${uid}`;
  const moreMenuId = `workload-inspector-more-menu-${uid}`;

  return (
    <Box
      component="section"
      role="region"
      aria-label={item.metadata.name}
      data-testid="workload-inspector"
      sx={{
        position: 'relative',
        zIndex: 0,
        isolation: 'isolate',
        display: 'flex',
        flexDirection: 'column',
        height: '100%',
        width: '100%',
        minWidth: 0,
        overflow: 'hidden',
        backgroundColor: theme.palette.background.paper,
        color: theme.palette.text.primary,
        '& .MuiPaper-root': {
          boxShadow: 'none',
          borderRadius: '2px',
        },
        '& button:focus-visible, & a:focus-visible, & [tabindex]:focus-visible': {
          outline: `2px solid ${focusRingColor}`,
          outlineOffset: '-2px',
        },
      }}
    >
      {/* Header */}
      <Box
        sx={{
          px: 2,
          pt: 1.5,
          pb: 1.25,
          borderBottom: '1px solid',
          borderColor: 'divider',
          flexShrink: 0,
        }}
      >
        <Box
          sx={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 1,
            mb: 0.5,
          }}
        >
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, minWidth: 0 }}>
            {showBack && (
              <Button
                size="small"
                variant="text"
                onClick={onClose}
                sx={{
                  minWidth: 'auto',
                  px: 0.75,
                  py: 0.25,
                  minHeight: 28,
                  fontSize: '0.8125rem',
                  textTransform: 'none',
                  color: focusRingColor,
                  borderRadius: '2px',
                  gap: 0.5,
                }}
              >
                <svg
                  width="12"
                  height="12"
                  viewBox="0 0 12 12"
                  fill="none"
                  aria-hidden="true"
                  style={{ flexShrink: 0 }}
                >
                  <path
                    d="M7.5 2L3.5 6L7.5 10"
                    stroke="currentColor"
                    strokeWidth="1.4"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                </svg>
                {t('translation|Back')}
              </Button>
            )}
            <Typography
              component="span"
              sx={{
                fontFamily: 'monospace',
                fontSize: '0.75rem',
                letterSpacing: '0.06em',
                textTransform: 'uppercase',
                color: theme.palette.text.secondary,
              }}
            >
              {item.kind}
            </Typography>
          </Box>

          <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, flexShrink: 0 }}>
            {detailsUrl && !isDeleted && (
              <MuiLink
                component={RouterLink}
                to={detailsUrl}
                underline="hover"
                sx={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 0.5,
                  fontSize: '0.8125rem',
                  color: focusRingColor,
                  whiteSpace: 'nowrap',
                }}
              >
                {t('translation|Open full page')}
                <svg
                  width="11"
                  height="11"
                  viewBox="0 0 12 12"
                  fill="none"
                  aria-hidden="true"
                  style={{ flexShrink: 0 }}
                >
                  <path
                    d="M4.5 2.5H9.5V7.5M9.5 2.5L2.5 9.5"
                    stroke="currentColor"
                    strokeWidth="1.3"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                </svg>
              </MuiLink>
            )}
            <IconButton
              size="small"
              onClick={onClose}
              aria-label={t('translation|Close')}
              sx={{
                color: theme.palette.text.secondary,
                borderRadius: '2px',
                width: 28,
                height: 28,
              }}
            >
              <svg width="14" height="14" viewBox="0 0 14 14" fill="none" aria-hidden="true">
                <path
                  d="M3 3L11 11M11 3L3 11"
                  stroke="currentColor"
                  strokeWidth="1.5"
                  strokeLinecap="round"
                />
              </svg>
            </IconButton>
          </Box>
        </Box>

        <Box
          component="h2"
          ref={headingRef}
          tabIndex={-1}
          sx={{
            m: 0,
            fontSize: '1.125rem',
            fontWeight: 600,
            lineHeight: 1.3,
            color: theme.palette.text.primary,
            overflowWrap: 'anywhere',
            wordBreak: 'break-word',
          }}
        >
          {item.metadata.name}
        </Box>

        <Box
          sx={{
            display: 'flex',
            alignItems: 'center',
            gap: 0.75,
            mt: 0.5,
            color: statusColor,
            fontSize: '0.8125rem',
            fontWeight:
              isDeleted || health.category === 'failed' || health.category === 'degraded'
                ? 600
                : 400,
            fontVariantNumeric: 'tabular-nums',
          }}
        >
          <HealthMark category={isDeleted ? 'failed' : health.category} />
          {isDeleted ? (
            <Box component="span">{t('translation|Deleted from cluster')}</Box>
          ) : (
            <>
              {ratio && <Box component="span">{ratio}</Box>}
              {label && <Box component="span">{label}</Box>}
            </>
          )}
        </Box>

        {isDeleted && (
          <Box
            role="status"
            sx={{
              mt: 1,
              px: 1.25,
              py: 0.75,
              fontSize: '0.75rem',
              color: theme.palette.text.primary,
              backgroundColor: theme.palette.action.hover,
              border: '1px solid',
              borderColor: 'divider',
              borderLeft: `3px solid ${theme.palette.error.main}`,
              borderRadius: '2px',
            }}
          >
            {t(
              'translation|This workload was removed from the cluster. Last known details stay open until you choose another item or close.'
            )}
          </Box>
        )}

        {!isDeleted && !podsWereRead && (
          <Box
            role="status"
            sx={{
              mt: 1,
              px: 1.25,
              py: 0.75,
              fontSize: '0.75rem',
              color: theme.palette.text.primary,
              backgroundColor: theme.palette.action.hover,
              border: '1px solid',
              borderColor: 'divider',
              borderLeft: `3px solid ${theme.palette.warning.main}`,
              borderRadius: '2px',
            }}
          >
            {t(
              'translation|Pods could not be read, so pod reasons, node, and restarts may be missing.'
            )}
          </Box>
        )}

        {metaFields.length > 0 && (
          <Box
            sx={{
              display: 'grid',
              gridTemplateColumns: 'repeat(2, minmax(0, 1fr))',
              columnGap: 2,
              rowGap: 0.75,
              mt: 1.25,
              pt: 1.25,
              borderTop: '1px solid',
              borderColor: 'divider',
            }}
          >
            {metaFields.map(field => (
              <Box key={field.key} sx={{ minWidth: 0 }}>
                <Box
                  sx={{
                    fontFamily: 'monospace',
                    fontSize: '0.75rem',
                    letterSpacing: '0.06em',
                    textTransform: 'uppercase',
                    color: theme.palette.text.secondary,
                  }}
                >
                  {field.label}
                </Box>
                <Box
                  sx={{
                    fontSize: '0.8125rem',
                    color: theme.palette.text.primary,
                    overflowWrap: 'anywhere',
                    fontVariantNumeric: 'tabular-nums',
                  }}
                >
                  {field.value}
                </Box>
              </Box>
            ))}
          </Box>
        )}
      </Box>

      {/* Tabs */}
      <Box
        role="tablist"
        aria-label={t('translation|Workload inspector sections')}
        sx={{
          display: 'flex',
          alignItems: 'stretch',
          gap: 0.5,
          px: 2,
          borderBottom: '1px solid',
          borderColor: 'divider',
          flexShrink: 0,
        }}
      >
        {tabs.map(tab => {
          const isSelected = currentTab === tab;
          const disabled = isDeleted && tab !== 'yaml';
          return (
            <Box
              key={tab}
              component="button"
              type="button"
              role="tab"
              id={`workload-inspector-tab-${tab}`}
              ref={(el: HTMLButtonElement | null) => {
                tabRefs.current[tab] = el;
              }}
              aria-selected={isSelected}
              aria-controls={`workload-inspector-panel-${tab}`}
              disabled={disabled}
              tabIndex={isSelected ? 0 : -1}
              onClick={() => {
                if (!disabled) setTabState({ uid, tab });
              }}
              onKeyDown={(e: KeyboardEvent<HTMLButtonElement>) => handleTabKeyDown(e, tab)}
              sx={{
                appearance: 'none',
                border: 0,
                borderBottom: '2px solid',
                borderBottomColor: isSelected ? theme.palette.text.primary : 'transparent',
                background: 'none',
                cursor: disabled ? 'default' : 'pointer',
                px: 1.25,
                py: 1,
                fontSize: '0.8125rem',
                fontWeight: isSelected ? 600 : 400,
                fontFamily: 'inherit',
                color: disabled
                  ? theme.palette.text.disabled
                  : isSelected
                  ? theme.palette.text.primary
                  : theme.palette.text.secondary,
                whiteSpace: 'nowrap',
                '&:hover': !disabled
                  ? {
                      color: theme.palette.text.primary,
                    }
                  : undefined,
              }}
            >
              {tabLabels[tab]}
            </Box>
          );
        })}
      </Box>

      {/* Active tab body (lazy mounted) */}
      <Box
        role="tabpanel"
        id={tabPanelId}
        aria-labelledby={`workload-inspector-tab-${currentTab}`}
        sx={{
          flex: '1 1 0%',
          minHeight: 0,
          minWidth: 0,
          overflowY: 'auto',
          overflowX: 'hidden',
          display: 'flex',
          flexDirection: 'column',
          '& .MuiTableContainer-root': {
            overflowX: 'auto',
            maxWidth: '100%',
          },
          '& .MuiDialogContent-root': {
            px: 1.5,
            py: 1,
          },
          '& .MuiDialogTitle-root': {
            display: 'none',
          },
        }}
      >
        {currentTab === 'logs' && !isDeleted && isSettled && (
          <Box
            onClickCapture={event => {
              const btn = (event.target as HTMLElement | null)?.closest('button');
              if (btn) {
                pendingActivityFocusRef.current = { el: btn, prefix: 'logs-' };
              }
            }}
            sx={{
              flex: '1 1 0%',
              minHeight: 320,
              minWidth: 0,
              display: 'flex',
              flexDirection: 'column',
              overflow: 'hidden',
              '& #xterm-container': {
                flex: '1 1 0%',
                minHeight: 0,
                height: 'auto !important',
                flexDirection: 'column !important',
              },
              '& .xterm': {
                height: '100% !important',
                boxSizing: 'border-box',
              },
            }}
          >
            <WorkloadLogs key={uid} item={item} initialPodName={initialPodName} compact />
          </Box>
        )}

        {currentTab === 'yaml' && (
          <Box
            sx={{
              flex: '1 1 0%',
              minHeight: 360,
              minWidth: 0,
              display: 'flex',
              flexDirection: 'column',
              overflow: 'hidden',
              '& .MuiDialogActions-root': {
                display: 'none',
              },
            }}
          >
            <EditorDialog
              key={uid}
              noDialog
              item={item.jsonData}
              open
              allowToHideManagedFields
              onClose={onClose}
              onSave={null}
            />
          </Box>
        )}

        {currentTab === 'events' && !isDeleted && isSettled && (
          <Box
            sx={{
              p: 1.5,
              minWidth: 0,
              '& .MuiPaper-root': { overflowX: 'auto' },
              // Hide Type (1) and From (3) in the 448 px inspector and collapse SimpleTable's 5-track grid to 3 tracks
              // so Reason, Message and Age are readable without sideways scrolling.
              '& table': {
                width: '100%',
                gridTemplateColumns:
                  'minmax(88px, 0.9fr) minmax(160px, 1.8fr) minmax(56px, auto) !important',
              },
              '& th:nth-of-type(1), & td:nth-of-type(1), & th:nth-of-type(3), & td:nth-of-type(3)':
                {
                  display: 'none',
                },
              '& th, & td': {
                px: 1,
                minWidth: 0,
                whiteSpace: 'normal',
                wordBreak: 'normal',
                overflowWrap: 'break-word',
              },
              '& td span': {
                wordBreak: 'normal !important',
                overflowWrap: 'break-word',
              },
              '& th:nth-of-type(5), & td:nth-of-type(5)': {
                whiteSpace: 'nowrap',
              },
            }}
          >
            <ObjectEventList key={uid} object={item} />
          </Box>
        )}

        {currentTab === 'details' && !isDeleted && isSettled && (
          <Box
            sx={{
              minWidth: 0,
              '& .MuiPaper-root': { overflowX: 'auto' },
              '& dt.MuiGrid-item': {
                flexBasis: '34%',
                maxWidth: '34%',
                wordBreak: 'normal',
              },
              '& dd.MuiGrid-item': {
                flexBasis: '66%',
                maxWidth: '66%',
              },
            }}
          >
            <DetailsHeaderActionsContext.Provider value={{ hideBuiltInActions: true }}>
              <KubeObjectDetails key={uid} resource={item} />
            </DetailsHeaderActionsContext.Provider>
          </Box>
        )}
      </Box>

      {/* Sticky single-row action footer (hidden when deleted) */}
      {!isDeleted && (
        <Box
          data-testid="workload-inspector-footer"
          sx={{
            flexShrink: 0,
            px: { xs: 1.5, sm: 2 },
            py: 1.25,
            borderTop: '1px solid',
            borderColor: 'divider',
            backgroundColor: theme.palette.background.paper,
            minWidth: 0,
          }}
        >
          <Box
            sx={{
              display: 'flex',
              alignItems: 'center',
              flexWrap: 'nowrap',
              gap: 0.75,
              minWidth: 0,
            }}
          >
            {primaryActions.map(action => {
              const isDenied = action.state === 'denied';
              const isDisabled = action.state !== 'allowed';
              return (
                <Button
                  key={action.key}
                  type="button"
                  size="small"
                  variant="outlined"
                  disabled={isDisabled}
                  aria-describedby={isDenied ? action.reasonId : undefined}
                  onClick={action.onClick}
                  sx={{
                    minWidth: 'auto',
                    minHeight: 32,
                    px: 1.125,
                    py: 0.5,
                    gap: 0.5,
                    borderRadius: '2px',
                    boxShadow: 'none',
                    fontSize: '0.8125rem',
                    fontWeight: 500,
                    lineHeight: 1.2,
                    textTransform: 'none',
                    whiteSpace: 'nowrap',
                    flexShrink: 0,
                    color: action.destructive
                      ? theme.palette.error.main
                      : theme.palette.text.primary,
                    borderColor: action.destructive
                      ? theme.palette.error.main
                      : theme.palette.divider,
                    backgroundColor: 'transparent',
                    '&:hover': {
                      boxShadow: 'none',
                      backgroundColor: theme.palette.action.hover,
                      borderColor: action.destructive
                        ? theme.palette.error.main
                        : theme.palette.text.secondary,
                    },
                    '&.Mui-disabled': {
                      opacity: 1,
                      color: theme.palette.text.secondary,
                      borderStyle: isDenied ? 'dashed' : 'solid',
                      borderColor: isDenied ? theme.palette.text.secondary : theme.palette.divider,
                      backgroundColor: isDenied ? theme.palette.action.hover : 'transparent',
                    },
                  }}
                >
                  {isDenied && lockIcon}
                  {action.label}
                </Button>
              );
            })}

            <Button
              ref={moreButtonRef}
              type="button"
              size="small"
              variant="outlined"
              aria-haspopup="menu"
              aria-expanded={Boolean(moreAnchorEl)}
              aria-controls={moreAnchorEl ? moreMenuId : undefined}
              onClick={e => setMoreAnchorEl(e.currentTarget)}
              sx={{
                ml: 'auto',
                minWidth: 'auto',
                minHeight: 32,
                px: 1.125,
                py: 0.5,
                gap: 0.5,
                borderRadius: '2px',
                boxShadow: 'none',
                fontSize: '0.8125rem',
                fontWeight: 500,
                lineHeight: 1.2,
                textTransform: 'none',
                whiteSpace: 'nowrap',
                flexShrink: 0,
                color: theme.palette.text.primary,
                borderColor: theme.palette.divider,
                backgroundColor: 'transparent',
                '&:hover': {
                  boxShadow: 'none',
                  backgroundColor: theme.palette.action.hover,
                  borderColor: theme.palette.text.secondary,
                },
              }}
            >
              {t('translation|More')}
              <svg
                width="10"
                height="10"
                viewBox="0 0 10 10"
                fill="none"
                aria-hidden="true"
                style={{ flexShrink: 0 }}
              >
                <path
                  d="M2.25 3.75L5 6.5L7.75 3.75"
                  stroke="currentColor"
                  strokeWidth="1.3"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
            </Button>
          </Box>

          {deniedPrimaryActions.length > 0 && (
            <Box
              sx={{
                mt: 0.75,
                display: 'flex',
                flexDirection: 'column',
                gap: 0.25,
              }}
            >
              {deniedPrimaryActions.map(action => (
                <Box
                  key={action.key}
                  id={action.reasonId}
                  sx={{
                    fontSize: '0.75rem',
                    lineHeight: 1.35,
                    color: theme.palette.text.secondary,
                  }}
                >
                  {`${action.label}: ${action.reason}`}
                </Box>
              ))}
            </Box>
          )}

          <Menu
            id={moreMenuId}
            anchorEl={moreAnchorEl}
            open={Boolean(moreAnchorEl)}
            onClose={() => setMoreAnchorEl(null)}
            anchorOrigin={{ vertical: 'top', horizontal: 'right' }}
            transformOrigin={{ vertical: 'bottom', horizontal: 'right' }}
            slotProps={{
              paper: {
                sx: {
                  borderRadius: '2px',
                  boxShadow: 'none',
                  border: '1px solid',
                  borderColor: 'divider',
                  backgroundColor: theme.palette.background.paper,
                  minWidth: 220,
                  maxWidth: 320,
                },
              },
            }}
          >
            <MenuItem
              disabled={updateState !== 'allowed'}
              aria-describedby={updateState === 'denied' ? editReasonId : undefined}
              onClick={() => {
                setMoreAnchorEl(null);
                pendingActivityFocusRef.current = {
                  el: moreButtonRef.current,
                  prefix: 'edit-',
                };
                moreButtonRef.current?.focus();
                triggerHiddenButton(editHostRef);
              }}
              sx={{
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'flex-start',
                py: 0.75,
                px: 1.5,
                fontSize: '0.8125rem',
                color: theme.palette.text.primary,
                '&.Mui-disabled': {
                  opacity: 1,
                  color: theme.palette.text.secondary,
                  borderLeft: updateState === 'denied' ? '2px dashed' : undefined,
                  borderColor: updateState === 'denied' ? theme.palette.text.secondary : undefined,
                  backgroundColor:
                    updateState === 'denied' ? theme.palette.action.hover : 'transparent',
                },
              }}
            >
              <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.75 }}>
                {updateState === 'denied' && lockIcon}
                <span>{t('translation|Edit YAML')}</span>
              </Box>
              {updateState === 'denied' && (
                <Box
                  id={editReasonId}
                  sx={{
                    mt: 0.25,
                    fontSize: '0.75rem',
                    lineHeight: 1.35,
                    color: theme.palette.text.secondary,
                    whiteSpace: 'normal',
                  }}
                >
                  {updateReason}
                </Box>
              )}
            </MenuItem>

            {canRollback && (
              <MenuItem
                disabled={updateState !== 'allowed'}
                aria-describedby={updateState === 'denied' ? rollbackReasonId : undefined}
                onClick={() => {
                  setMoreAnchorEl(null);
                  moreButtonRef.current?.focus();
                  triggerHiddenButton(rollbackHostRef);
                }}
                sx={{
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'flex-start',
                  py: 0.75,
                  px: 1.5,
                  fontSize: '0.8125rem',
                  color: theme.palette.text.primary,
                  '&.Mui-disabled': {
                    opacity: 1,
                    color: theme.palette.text.secondary,
                    borderLeft: updateState === 'denied' ? '2px dashed' : undefined,
                    borderColor:
                      updateState === 'denied' ? theme.palette.text.secondary : undefined,
                    backgroundColor:
                      updateState === 'denied' ? theme.palette.action.hover : 'transparent',
                  },
                }}
              >
                <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.75 }}>
                  {updateState === 'denied' && lockIcon}
                  <span>{t('translation|Rollback')}</span>
                </Box>
                {updateState === 'denied' && (
                  <Box
                    id={rollbackReasonId}
                    sx={{
                      mt: 0.25,
                      fontSize: '0.75rem',
                      lineHeight: 1.35,
                      color: theme.palette.text.secondary,
                      whiteSpace: 'normal',
                    }}
                  >
                    {updateReason}
                  </Box>
                )}
              </MenuItem>
            )}
          </Menu>

          {/* Prime auth queries before hidden AuthVisible mounts so one SSAR runs and check errors stay usable */}
          {isSettled && (
            <>
              <AuthPrefetchSibling key={`auth-${uid}`} queries={authQueryOptions} />
              <Box key={uid} sx={{ display: 'none' }} aria-hidden="true">
                {canRestart && (
                  <span ref={restartHostRef}>
                    <RestartButton item={item} noRedirect />
                  </span>
                )}
                {canScale && (
                  <span ref={scaleHostRef}>
                    <ScaleButton item={item as Parameters<typeof ScaleButton>[0]['item']} />
                  </span>
                )}
                <span ref={deleteHostRef}>
                  <DeleteButton item={item} noRedirect />
                </span>
                <span ref={editHostRef}>
                  <EditButton item={item} />
                </span>
                {canRollback && (
                  <span ref={rollbackHostRef}>
                    <RollbackButton item={item} noRedirect />
                  </span>
                )}
              </Box>
            </>
          )}
        </Box>
      )}
    </Box>
  );
}
