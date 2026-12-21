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
import { useTheme } from '@mui/material/styles';
import useMediaQuery from '@mui/material/useMediaQuery';
import { visuallyHidden } from '@mui/utils';
import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useSelectedClusters } from '../../lib/k8s';
import type { ApiError } from '../../lib/k8s/api/v2/ApiError';
import type { QueryListResponse } from '../../lib/k8s/api/v2/hooks';
import type { Workload, WorkloadHealthCategory } from '../../lib/k8s/Workload';
import {
  createWorkloadIndex,
  getWorkloadHealth,
  type WorkloadHealth,
} from '../../lib/k8s/workloadHealth';
import { useFilterFunc } from '../../lib/util';
import { ClusterGroupErrorMessage } from '../cluster/ClusterGroupErrorMessage';
import Link from '../common/Link';
import ResourceListView from '../common/Resource/ResourceListView';
import SectionFilterHeader from '../common/SectionFilterHeader';
import { type TabStatusMap, useSetTabStatus } from '../SectionsLayout/TabStatus';

const HEALTH_REFRESH_MS = 60 * 1000;

const HEALTH_RANK: Record<WorkloadHealthCategory, number> = {
  failed: 0,
  degraded: 1,
  transitional: 2,
  healthy: 3,
  suspended: 4,
};

export interface WorkloadListSource {
  kind: string;
  tabName: string;
  label: string;
  list: QueryListResponse<any, Workload, ApiError>;
  /** Optional CRDs (JobSet, LeaderWorkerSet) return 404 when not installed on a cluster. */
  optional?: boolean;
}

export interface WorkloadListProps {
  sources: WorkloadListSource[];
}

function getClusterErrors(
  list: QueryListResponse<any, Workload, ApiError>,
  cluster: string,
  multiCluster: boolean
): ApiError[] {
  return (list.errors ?? []).filter(err => (err.cluster ? err.cluster === cluster : !multiCluster));
}

function isOptionalIgnoredError(
  source: WorkloadListSource,
  cluster: string,
  multiCluster: boolean
): boolean {
  if (!source.optional) return false;
  if (source.list.clusterResults?.[cluster]) return false;
  const errs = getClusterErrors(source.list, cluster, multiCluster);
  // Kubernetes answers 403 before checking whether an optional CRD exists, so treat 403 like 404.
  return errs.length > 0 && errs.every(err => err.status === 404 || err.status === 403);
}

function hasListSettledForCluster(
  source: WorkloadListSource,
  cluster: string,
  multiCluster: boolean
): boolean {
  const cr = source.list.clusterResults?.[cluster];
  if (cr) return !cr.isLoading;
  if (getClusterErrors(source.list, cluster, multiCluster).length > 0) return true;
  if (
    !multiCluster &&
    !source.list.isLoading &&
    source.list.status !== 'pending' &&
    (source.list.items !== null || source.list.isError)
  ) {
    return true;
  }
  return false;
}

function didListSucceedForCluster(
  source: WorkloadListSource,
  cluster: string,
  multiCluster: boolean
): boolean {
  const cr = source.list.clusterResults?.[cluster];
  if (cr) return !cr.isLoading && !cr.isError;
  if (
    !multiCluster &&
    !source.list.isLoading &&
    !source.list.isError &&
    source.list.items !== null
  ) {
    return true;
  }
  return false;
}

function werePodsReadForCluster(
  podsSource: WorkloadListSource | undefined,
  cluster: string,
  multiCluster: boolean
): boolean {
  if (!podsSource) return false;
  const cr = podsSource.list.clusterResults?.[cluster];
  if (cr) {
    return !cr.isLoading && !cr.isError && !cr.isPartial && cr.hasCompleteSnapshot !== false;
  }
  if (
    !multiCluster &&
    !podsSource.list.isLoading &&
    !podsSource.list.isError &&
    podsSource.list.items !== null
  ) {
    return true;
  }
  return false;
}

function getClusterItems(
  source: WorkloadListSource,
  cluster: string,
  multiCluster: boolean
): Workload[] {
  const cr = source.list.clusterResults?.[cluster];
  if (cr) return cr.items ?? [];
  if (!multiCluster && source.list.items) return source.list.items;
  return [];
}

function formatStatusParts(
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

function sortByHealth(a: Workload, b: Workload, healthByItem: Map<Workload, WorkloadHealth>) {
  const ha = healthByItem.get(a) ?? { category: 'healthy' as const };
  const hb = healthByItem.get(b) ?? { category: 'healthy' as const };

  const rankDiff = HEALTH_RANK[ha.category] - HEALTH_RANK[hb.category];
  if (rankDiff !== 0) return rankDiff;

  const share = (h: WorkloadHealth) =>
    h.total !== undefined && h.total > 0 ? (h.ready ?? 0) / h.total : 1;
  const shareDiff = share(ha) - share(hb);
  if (shareDiff !== 0) return shareDiff;

  const timeOf = (w: Workload) =>
    w.metadata.creationTimestamp ? new Date(w.metadata.creationTimestamp).getTime() : 0;
  const ageDiff = timeOf(b) - timeOf(a);
  if (ageDiff !== 0) return ageDiff;

  return (a.metadata.name ?? '').localeCompare(b.metadata.name ?? '');
}

function HealthMark({ category }: { category: WorkloadHealthCategory }) {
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

function summarizeReason(errors: ApiError[]): string {
  const statuses = new Set(errors.map(err => err.status).filter(Boolean));
  if (statuses.size === 1) {
    const [code] = statuses;
    if (code === 403) return '403 Forbidden';
    if (code === 401) return '401 Unauthorized';
    return `HTTP ${code}`;
  }
  if (statuses.size > 1) {
    return [...statuses].map(code => `HTTP ${code}`).join(', ');
  }
  return errors[0]?.message || 'error';
}

export default function WorkloadList({ sources }: WorkloadListProps) {
  const { t } = useTranslation(['translation', 'glossary']);
  const theme = useTheme();
  // Keep Name and Status unclipped across every width from 480 to 1440 px, accounting for the
  // 176 px rail that appears at 760 px and widens to 224 px at 960 px.
  const isNarrow = useMediaQuery('(max-width:859.95px)');
  const isMidCompact = useMediaQuery('(max-width:1023.95px)');
  const isCompactWidth = useMediaQuery('(max-width:1024px)');
  const focusRingColor =
    theme.palette.link?.color ?? theme.palette.link?.main ?? theme.palette.primary.main;
  const selectedClusters = useSelectedClusters();
  const filterFunc = useFilterFunc();
  const [showErrorDetails, setShowErrorDetails] = useState(false);

  // Recompute time-based health at least once a minute so "starting" ends by time alone.
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), HEALTH_REFRESH_MS);
    return () => window.clearInterval(id);
  }, []);

  const activeClusters = useMemo(() => {
    if (selectedClusters.length > 0) return selectedClusters;
    const discovered = new Set<string>();
    sources.forEach(({ list }) => {
      Object.keys(list.clusterResults ?? {}).forEach(cluster => discovered.add(cluster));
      (list.errors ?? []).forEach(err => {
        if (err.cluster) discovered.add(err.cluster);
      });
    });
    return discovered.size > 0 ? [...discovered] : [''];
  }, [selectedClusters, sources]);

  const multiCluster = activeClusters.length > 1;
  const watchErrors = useMemo(
    () => sources.flatMap(({ list }) => list.watchErrors ?? []),
    [sources]
  );

  const computed = useMemo(() => {
    const readyClusters = activeClusters.filter(cluster =>
      sources.every(source => hasListSettledForCluster(source, cluster, multiCluster))
    );

    const podsSource = sources.find(source => source.kind === 'Pod');
    const allReadyItems: Workload[] = [];
    const itemsBySource = new Map<WorkloadListSource, Workload[]>();

    for (const source of sources) {
      const sourceItems = readyClusters.flatMap(cluster =>
        getClusterItems(source, cluster, multiCluster)
      );
      itemsBySource.set(source, sourceItems);
      allReadyItems.push(...sourceItems);
    }

    const index = createWorkloadIndex(allReadyItems);
    const podsReadByCluster = new Map<string, boolean>(
      readyClusters.map(cluster => [
        cluster,
        werePodsReadForCluster(podsSource, cluster, multiCluster),
      ])
    );

    const healthByItem = new Map<Workload, WorkloadHealth>();
    for (const item of allReadyItems) {
      const podsWereRead =
        podsReadByCluster.get(item.cluster) ??
        (!multiCluster && readyClusters.length === 1 && podsReadByCluster.get(readyClusters[0]));
      healthByItem.set(
        item,
        getWorkloadHealth(item, {
          pods: item.kind === 'Pod' ? undefined : podsWereRead ? index.getPods(item) : undefined,
          now,
        })
      );
    }

    const nonPodItems = sources
      .filter(source => source.kind !== 'Pod')
      .flatMap(source => itemsBySource.get(source) ?? []);

    const rows =
      readyClusters.length === 0 ? null : nonPodItems.filter(item => !index.hasListedOwner(item));

    // Read errors across active clusters, excluding 404/403 on optional CRDs.
    const readErrors: ApiError[] = [];
    const failedKindsByCluster = new Map<string, Set<string>>();
    let podsFailed = false;

    for (const source of sources) {
      for (const cluster of activeClusters) {
        if (isOptionalIgnoredError(source, cluster, multiCluster)) continue;
        const errs = getClusterErrors(source.list, cluster, multiCluster);
        if (errs.length === 0) continue;
        readErrors.push(...errs);
        if (source.kind === 'Pod') podsFailed = true;
        const key = multiCluster ? cluster : '';
        const set = failedKindsByCluster.get(key) ?? new Set<string>();
        set.add(source.label);
        failedKindsByCluster.set(key, set);
      }
    }

    // Namespace-filtered summary counts and tab statuses share useFilterFunc().
    const visibleRows = rows ? rows.filter(item => filterFunc(item)) : [];
    let failing = 0;
    let partial = 0;
    let starting = 0;
    for (const item of visibleRows) {
      const cat = healthByItem.get(item)?.category;
      if (cat === 'failed') failing++;
      else if (cat === 'degraded') partial++;
      else if (cat === 'transitional') starting++;
    }

    const hiddenOwnedCount =
      readyClusters.length === 0
        ? 0
        : nonPodItems.filter(item => index.hasListedOwner(item) && filterFunc(item)).length;

    const tabStatus: TabStatusMap = {};
    if (readyClusters.length > 0) {
      const nonPodSources = sources.filter(source => source.kind !== 'Pod');
      const anyNonPodSucceeded = nonPodSources.some(source =>
        readyClusters.some(cluster => didListSucceedForCluster(source, cluster, multiCluster))
      );
      const anyNonPodFailed = nonPodSources.some(source =>
        readyClusters.some(
          cluster =>
            !isOptionalIgnoredError(source, cluster, multiCluster) &&
            getClusterErrors(source.list, cluster, multiCluster).length > 0
        )
      );

      if (anyNonPodSucceeded || !anyNonPodFailed) {
        tabStatus.workloads = {
          total: visibleRows.length,
          failed: failing,
          degraded: partial,
        };
      } else {
        tabStatus.workloads = { unavailable: true };
      }

      for (const source of sources) {
        const allOptionalAbsent =
          source.optional &&
          readyClusters.every(cluster => isOptionalIgnoredError(source, cluster, multiCluster));
        if (allOptionalAbsent) {
          continue;
        }

        const anySucceeded = readyClusters.some(cluster =>
          didListSucceedForCluster(source, cluster, multiCluster)
        );
        const anyFailed = readyClusters.some(
          cluster =>
            !isOptionalIgnoredError(source, cluster, multiCluster) &&
            getClusterErrors(source.list, cluster, multiCluster).length > 0
        );

        if (!anySucceeded && anyFailed) {
          tabStatus[source.tabName] = { unavailable: true };
          continue;
        }

        const sourceVisible = (itemsBySource.get(source) ?? []).filter(item => filterFunc(item));
        let kindFailed = 0;
        let kindDegraded = 0;
        for (const item of sourceVisible) {
          const cat = healthByItem.get(item)?.category;
          if (cat === 'failed') kindFailed++;
          else if (cat === 'degraded') kindDegraded++;
        }
        tabStatus[source.tabName] = {
          total: sourceVisible.length,
          failed: kindFailed,
          degraded: kindDegraded,
        };
      }
    }

    return {
      readyClusters,
      rows,
      healthByItem,
      visibleCount: visibleRows.length,
      failing,
      partial,
      starting,
      hiddenOwnedCount,
      tabStatus,
      readErrors,
      failedKindsByCluster,
      podsFailed,
    };
  }, [activeClusters, filterFunc, multiCluster, now, sources]);

  useSetTabStatus(computed.tabStatus);

  const failedKindsSummary = useMemo(() => {
    const parts: string[] = [];
    for (const [cluster, kinds] of computed.failedKindsByCluster.entries()) {
      const list = [...kinds].join(', ');
      parts.push(cluster ? `${cluster}: ${list}` : list);
    }
    return parts.join('; ');
  }, [computed.failedKindsByCluster]);

  const summaryLine = (
    <Box
      sx={{
        display: 'flex',
        flexWrap: 'wrap',
        alignItems: 'center',
        columnGap: 1,
        rowGap: 0.25,
        fontSize: '0.8125rem',
        fontVariantNumeric: 'tabular-nums',
      }}
    >
      {computed.rows !== null && (
        <>
          <Box component="span" sx={{ color: theme.palette.text.primary, fontWeight: 500 }}>
            {t('translation|{{ count }} workloads', { count: computed.visibleCount })}
          </Box>
          {computed.failing > 0 && (
            <>
              <Box component="span" aria-hidden="true" sx={{ color: theme.palette.text.secondary }}>
                ·
              </Box>
              <Box component="span" sx={{ color: theme.palette.error.main, fontWeight: 600 }}>
                {t('translation|{{ count }} failing', { count: computed.failing })}
              </Box>
            </>
          )}
          {computed.partial > 0 && (
            <>
              <Box component="span" aria-hidden="true" sx={{ color: theme.palette.text.secondary }}>
                ·
              </Box>
              <Box component="span" sx={{ color: theme.palette.warning.main, fontWeight: 600 }}>
                {t('translation|{{ count }} partial', { count: computed.partial })}
              </Box>
            </>
          )}
          {computed.starting > 0 && (
            <>
              <Box component="span" aria-hidden="true" sx={{ color: theme.palette.text.secondary }}>
                ·
              </Box>
              <Box component="span" sx={{ color: theme.palette.text.secondary }}>
                {t('translation|{{ count }} starting', { count: computed.starting })}
              </Box>
            </>
          )}
          {computed.hiddenOwnedCount > 0 && (
            <>
              <Box component="span" aria-hidden="true" sx={{ color: theme.palette.text.secondary }}>
                ·
              </Box>
              <Box
                component="span"
                sx={{ color: theme.palette.text.secondary, fontSize: '0.75rem' }}
              >
                {t('translation|Owned ReplicaSets & Jobs hidden')}
              </Box>
            </>
          )}
        </>
      )}
    </Box>
  );

  return (
    <Box
      sx={{
        pt: 1.5,
        pb: 3,
        '& .MuiPaper-root': {
          boxShadow: 'none',
          borderRadius: '2px',
        },
        '& table': {
          borderRadius: '2px',
        },
        '& thead th': {
          fontFamily: 'monospace',
          fontSize: '0.75rem',
          letterSpacing: '0.06em',
          textTransform: 'uppercase',
          py: 1,
          whiteSpace: 'nowrap',
        },
        '& tbody tr > td': {
          height: '40px',
          py: 0.75,
          fontSize: '0.8125rem',
          whiteSpace: 'nowrap',
          overflow: 'hidden',
          textOverflow: 'ellipsis',
          alignItems: 'center',
        },
        '& tbody tr > td .MuiTypography-root': {
          fontSize: 'inherit',
        },
        '& tbody tr > td:last-of-type': {
          textOverflow: 'clip',
        },
        '& tbody tr > td:first-of-type': {
          borderLeft: '3px solid transparent',
        },
        '& tbody tr:has([data-health="failed"]) > td:first-of-type': {
          borderLeftColor: theme.palette.error.main,
        },
        '& tbody tr:has([data-health="degraded"]) > td:first-of-type': {
          borderLeftColor: theme.palette.warning.main,
        },
        '& button:focus-visible, & a:focus-visible, & [tabindex]:focus-visible': {
          outline: `2px solid ${focusRingColor}`,
          outlineOffset: '-2px',
        },
      }}
    >
      {computed.readErrors.length > 0 && (
        <Box
          role="alert"
          sx={{
            mx: { xs: 0, sm: 2 },
            mb: 1.5,
            px: 1.5,
            py: 1,
            border: '1px solid',
            borderColor: 'divider',
            borderLeft: `3px solid ${theme.palette.warning.main}`,
            borderRadius: '2px',
            backgroundColor: theme.palette.background.paper,
            fontSize: '0.8125rem',
          }}
        >
          <Box
            sx={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 1.5,
              flexWrap: 'wrap',
            }}
          >
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, minWidth: 0 }}>
              <Box
                component="span"
                aria-hidden="true"
                sx={{ color: theme.palette.warning.main, display: 'inline-flex', flexShrink: 0 }}
              >
                {computed.readErrors.every(err => err.status === 403) ? (
                  <svg width="14" height="14" viewBox="0 0 16 16" fill="none">
                    <rect
                      x="3"
                      y="7"
                      width="10"
                      height="7"
                      rx="1"
                      stroke="currentColor"
                      strokeWidth="1.5"
                    />
                    <path
                      d="M5.5 7V5a2.5 2.5 0 0 1 5 0v2"
                      stroke="currentColor"
                      strokeWidth="1.5"
                    />
                  </svg>
                ) : (
                  <svg width="14" height="14" viewBox="0 0 16 16" fill="none">
                    <path
                      d="M8 2L14.5 13.5H1.5L8 2Z"
                      stroke="currentColor"
                      strokeWidth="1.4"
                      strokeLinejoin="round"
                    />
                    <path d="M8 6.5V9.5" stroke="currentColor" strokeWidth="1.4" />
                    <circle cx="8" cy="11.5" r="0.8" fill="currentColor" />
                  </svg>
                )}
              </Box>
              <Box component="span" sx={{ color: theme.palette.text.primary }}>
                {t(
                  'translation|Could not read {{ kinds }} ({{ reason }}). Table results are incomplete.',
                  {
                    kinds: failedKindsSummary,
                    reason: summarizeReason(computed.readErrors),
                  }
                )}
                {computed.podsFailed
                  ? ` ${t('translation|Reasons can be missing because Pods could not be read.')}`
                  : ''}
              </Box>
            </Box>
            <Button
              size="small"
              variant="text"
              onClick={() => setShowErrorDetails(open => !open)}
              sx={{
                fontSize: '0.75rem',
                minHeight: '28px',
                color: focusRingColor,
                textTransform: 'none',
                borderRadius: '2px',
                flexShrink: 0,
              }}
            >
              {showErrorDetails ? t('translation|Hide details') : t('translation|Show details')}
            </Button>
          </Box>
          {showErrorDetails && (
            <Box sx={{ mt: 1 }}>
              <ClusterGroupErrorMessage errors={computed.readErrors} />
            </Box>
          )}
        </Box>
      )}

      <ResourceListView
        id="headlamp-workloads"
        reflectInURL
        errors={null}
        watchErrors={watchErrors}
        defaultSortingColumn={{ id: 'pods', desc: false }}
        hideColumns={
          isNarrow
            ? ['kind', 'namespace', 'cluster', 'age']
            : isMidCompact
            ? ['namespace', 'cluster', 'age']
            : isCompactWidth
            ? ['age']
            : undefined
        }
        title={
          <Box sx={{ px: { xs: 0, sm: 2 }, pb: 1 }}>
            <SectionFilterHeader
              noPadding
              noNamespaceFilter={false}
              title={
                <Box component="span" sx={visuallyHidden}>
                  {t('glossary|Workloads')}
                </Box>
              }
              titleSideActions={[summaryLine]}
            />
          </Box>
        }
        columns={[
          'kind',
          {
            id: 'name',
            label: t('translation|Name'),
            gridTemplate: isNarrow ? 'minmax(84px, 1fr)' : 'minmax(110px, 1.2fr)',
            getValue: item => item.metadata.name,
            render: item => (
              <Link
                kubeObject={item}
                tooltip={item.metadata.name}
                sx={{
                  display: 'block',
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  whiteSpace: 'nowrap',
                }}
              />
            ),
          },
          'namespace',
          'cluster',
          {
            id: 'pods',
            label: t('translation|Status'),
            // Give Status room for long Kubernetes reasons (e.g. ProgressDeadlineExceeded) before Name.
            gridTemplate: 'minmax(256px, auto)',
            getValue: item => {
              const health = computed.healthByItem.get(item) ?? { category: 'healthy' as const };
              return formatStatusParts(item, health, t).text;
            },
            sort: (a, b) => sortByHealth(a, b, computed.healthByItem),
            render: item => {
              const health = computed.healthByItem.get(item) ?? { category: 'healthy' as const };
              const { ratio, label } = formatStatusParts(item, health, t);
              const color =
                health.category === 'failed'
                  ? theme.palette.error.main
                  : health.category === 'degraded'
                  ? theme.palette.warning.main
                  : theme.palette.text.secondary;
              const fontWeight =
                health.category === 'failed' || health.category === 'degraded' ? 600 : 400;

              return (
                <Box
                  component="span"
                  data-health={health.category}
                  sx={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 0.75,
                    minWidth: 0,
                    maxWidth: '100%',
                    color,
                    fontWeight,
                    fontVariantNumeric: 'tabular-nums',
                  }}
                >
                  <HealthMark category={health.category} />
                  {ratio && <Box component="span">{ratio}</Box>}
                  {label && (
                    <Box
                      component="span"
                      title={label}
                      sx={{
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        whiteSpace: 'nowrap',
                      }}
                    >
                      {label}
                    </Box>
                  )}
                </Box>
              );
            },
          },
          'age',
        ]}
        data={computed.rows}
        headerProps={{ noNamespaceFilter: false }}
      />
    </Box>
  );
}
