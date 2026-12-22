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
import { alpha, useTheme } from '@mui/material/styles';
import useMediaQuery from '@mui/material/useMediaQuery';
import { visuallyHidden } from '@mui/utils';
import {
  createContext,
  type KeyboardEvent,
  type MouseEvent,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { useTranslation } from 'react-i18next';
import { useSelectedClusters } from '../../lib/k8s';
import type { ApiError } from '../../lib/k8s/api/v2/ApiError';
import type { QueryListResponse } from '../../lib/k8s/api/v2/hooks';
import type Pod from '../../lib/k8s/pod';
import type { Workload, WorkloadHealthCategory } from '../../lib/k8s/Workload';
import {
  createWorkloadIndex,
  getWorkloadHealth,
  type WorkloadHealth,
} from '../../lib/k8s/workloadHealth';
import { useShortcut } from '../../lib/useShortcut';
import { useFilterFunc } from '../../lib/util';
import { useTypedSelector } from '../../redux/hooks';
import { ClusterGroupErrorMessage } from '../cluster/ClusterGroupErrorMessage';
import Link from '../common/Link';
import ResourceListView from '../common/Resource/ResourceListView';
import SectionFilterHeader from '../common/SectionFilterHeader';
import { type TabStatusMap, useSetTabStatus } from '../SectionsLayout/TabStatus';
import WorkloadInspector, { formatStatusParts, HealthMark } from './WorkloadInspector';

const HEALTH_REFRESH_MS = 60 * 1000;
const INSPECTOR_WIDTH_PX = 448;

const ChosenUidContext = createContext<string | undefined>(undefined);

function WorkloadNameCell({ item }: { item: Workload }) {
  const chosenUid = useContext(ChosenUidContext);
  const uid = getWorkloadKey(item);
  const isChosen = uid === chosenUid;
  return (
    <Link
      kubeObject={item}
      tooltip={item.metadata.name}
      data-workload-uid={uid}
      aria-current={isChosen ? 'true' : undefined}
      sx={{
        display: 'block',
        overflow: 'hidden',
        textOverflow: 'ellipsis',
        whiteSpace: 'nowrap',
        fontWeight: isChosen ? 700 : undefined,
      }}
    />
  );
}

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

interface SelectedSnapshot {
  uid: string;
  cluster: string;
  kind: string;
  item: Workload;
  health: WorkloadHealth;
  pods?: Pod[];
  podsWereRead: boolean;
}

function getWorkloadKey(item: Workload): string {
  return (
    item.metadata.uid ??
    `${item.cluster ?? ''}::${item.kind}::${item.metadata.namespace ?? ''}::${item.metadata.name}`
  );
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

function isEditableElement(el: Element | null): boolean {
  if (!el) return false;
  const htmlEl = el as HTMLElement;
  const tag = htmlEl.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
  if (htmlEl.isContentEditable) return true;
  if (htmlEl.closest('.monaco-editor')) return true;
  return false;
}

function hasBlockingLayerAbove(target: HTMLElement | null): boolean {
  if (
    target?.closest(
      '[role="menu"], [role="dialog"], [role="listbox"], [role="tooltip"], .MuiMenu-root, .MuiPopover-root, .MuiDialog-root, .find-widget'
    )
  ) {
    return true;
  }
  if (
    document.querySelector(
      '[role="menu"], [role="dialog"], [role="listbox"], .MuiModal-root:not([aria-hidden="true"]), .find-widget.visible'
    )
  ) {
    return true;
  }
  return false;
}

export default function WorkloadList({ sources }: WorkloadListProps) {
  const { t } = useTranslation(['translation', 'glossary']);
  const theme = useTheme();
  const isDockedWidth = useMediaQuery('(min-width:1280px)');
  const isSheetWidth = useMediaQuery('(max-width:599.95px)');
  const focusRingColor =
    theme.palette.link?.color ?? theme.palette.link?.main ?? theme.palette.primary.main;
  const selectedClusters = useSelectedClusters();
  const filterFunc = useFilterFunc();
  const hasOpenActivity = useTypedSelector(state =>
    Object.values(state.activity?.activities ?? {}).some(activity => !activity.minimized)
  );
  const [showErrorDetails, setShowErrorDetails] = useState(false);
  const [selected, setSelected] = useState<SelectedSnapshot | null>(null);

  const listPaneRef = useRef<HTMLDivElement | null>(null);
  const inspectorContainerRef = useRef<HTMLDivElement | null>(null);
  const inspectorHeadingRef = useRef<HTMLHeadingElement | null>(null);
  const focusedUidRef = useRef<string | null>(null);
  const prevVisibleUidsRef = useRef<string[]>([]);

  // Measure the room the list pane itself has (not the window) so columns adapt when the inspector opens.
  const [listWidth, setListWidth] = useState<number>(0);
  useEffect(() => {
    const el = listPaneRef.current;
    if (!el) return;
    const measure = () => {
      const width = el.clientWidth;
      setListWidth(prev => (prev === width ? prev : width));
    };
    measure();
    if (typeof ResizeObserver !== 'undefined') {
      const observer = new ResizeObserver(entries => {
        const entry = entries[0];
        if (!entry) return;
        const width = Math.round(entry.contentRect.width);
        setListWidth(prev => (prev === width ? prev : width));
      });
      observer.observe(el);
      return () => observer.disconnect();
    }
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, []);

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
    const podsByItem = new Map<Workload, Pod[] | undefined>();
    const podsWereReadByItem = new Map<Workload, boolean>();

    for (const item of allReadyItems) {
      const podsWereRead =
        podsReadByCluster.get(item.cluster) ??
        (!multiCluster &&
          readyClusters.length === 1 &&
          Boolean(podsReadByCluster.get(readyClusters[0])));
      const itemPods =
        item.kind === 'Pod' ? undefined : podsWereRead ? index.getPods(item) : undefined;
      podsByItem.set(item, itemPods);
      podsWereReadByItem.set(item, Boolean(podsWereRead));
      healthByItem.set(
        item,
        getWorkloadHealth(item, {
          pods: itemPods,
          now,
        })
      );
    }

    const nonPodItems = sources
      .filter(source => source.kind !== 'Pod')
      .flatMap(source => itemsBySource.get(source) ?? []);

    const nonPodByUid = new Map<string, Workload>();
    for (const item of nonPodItems) {
      nonPodByUid.set(getWorkloadKey(item), item);
    }

    const succeededKindCluster = new Set<string>();
    for (const source of sources) {
      if (source.kind === 'Pod') continue;
      for (const cluster of activeClusters) {
        if (didListSucceedForCluster(source, cluster, multiCluster)) {
          succeededKindCluster.add(`${source.kind}::${cluster}`);
        }
      }
    }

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
      nonPodByUid,
      succeededKindCluster,
      healthByItem,
      podsByItem,
      podsWereReadByItem,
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

  // Derive live selected state + deleted status without dropping the last known snapshot.
  const activeSelection = useMemo(() => {
    if (!selected) return null;
    const liveItem = computed.nonPodByUid.get(selected.uid);
    if (liveItem) {
      return {
        ...selected,
        item: liveItem,
        health: computed.healthByItem.get(liveItem) ?? selected.health,
        pods: computed.podsByItem.get(liveItem),
        podsWereRead: computed.podsWereReadByItem.get(liveItem) ?? selected.podsWereRead,
        isDeleted: false,
      };
    }

    const listSucceeded =
      computed.succeededKindCluster.has(`${selected.kind}::${selected.cluster}`) ||
      (!multiCluster &&
        activeClusters.length === 1 &&
        computed.succeededKindCluster.has(`${selected.kind}::${activeClusters[0]}`));

    return {
      ...selected,
      isDeleted: listSucceeded,
    };
  }, [activeClusters, computed, multiCluster, selected]);

  // Keep the snapshot up to date with the latest known live object so YAML stays fresh if deleted later.
  useEffect(() => {
    if (!selected || !activeSelection || activeSelection.isDeleted) return;
    if (
      activeSelection.item !== selected.item ||
      activeSelection.health !== selected.health ||
      activeSelection.pods !== selected.pods ||
      activeSelection.podsWereRead !== selected.podsWereRead
    ) {
      setSelected({
        uid: selected.uid,
        cluster: selected.cluster,
        kind: selected.kind,
        item: activeSelection.item,
        health: activeSelection.health,
        pods: activeSelection.pods,
        podsWereRead: activeSelection.podsWereRead,
      });
    }
  }, [activeSelection, selected]);

  const selectItem = useCallback(
    (item: Workload) => {
      const uid = getWorkloadKey(item);
      setSelected({
        uid,
        cluster: item.cluster || activeClusters[0] || '',
        kind: item.kind,
        item,
        health: computed.healthByItem.get(item) ?? { category: 'healthy' },
        pods: computed.podsByItem.get(item),
        podsWereRead: computed.podsWereReadByItem.get(item) ?? true,
      });
    },
    [activeClusters, computed]
  );

  const focusRowLink = useCallback((uid: string) => {
    const links = listPaneRef.current?.querySelectorAll<HTMLAnchorElement>(
      'tbody a[data-workload-uid]'
    );
    if (!links) return false;
    for (const link of links) {
      if (link.dataset.workloadUid === uid) {
        link.focus({ preventScroll: true });
        return true;
      }
    }
    return false;
  }, []);

  const closeInspector = useCallback(
    (restoreFocus: boolean) => {
      const uidToFocus = selected?.uid;
      setSelected(null);
      if (restoreFocus && uidToFocus) {
        window.requestAnimationFrame(() => {
          focusRowLink(uidToFocus);
        });
        // Also restore synchronously when the list pane is not inert (e.g. docked mode and unit tests).
        if (listPaneRef.current) {
          (listPaneRef.current as HTMLElement & { inert: boolean }).inert = false;
        }
        focusRowLink(uidToFocus);
      }
    },
    [focusRowLink, selected?.uid]
  );

  // Under 1280 px the inspector covers the list pane; make covered items unfocusable
  // and move focus into the inspector heading so focus is never stranded on document.body.
  const isListCovered = Boolean(activeSelection) && !isDockedWidth;
  useEffect(() => {
    const el = listPaneRef.current as (HTMLDivElement & { inert?: boolean }) | null;
    if (el && 'inert' in el) {
      el.inert = isListCovered;
    }
    if (
      isListCovered &&
      inspectorContainerRef.current &&
      !inspectorContainerRef.current.contains(document.activeElement)
    ) {
      inspectorHeadingRef.current?.focus({ preventScroll: true });
    }
  }, [isListCovered, activeSelection?.uid]);

  // Move focus to the next visible row if the currently focused row disappears from the list.
  useEffect(() => {
    const links = Array.from(
      listPaneRef.current?.querySelectorAll<HTMLAnchorElement>('tbody a[data-workload-uid]') ?? []
    );
    const currentUids = links.map(l => l.dataset.workloadUid ?? '');
    const focusedUid = focusedUidRef.current;

    if (
      focusedUid &&
      !currentUids.includes(focusedUid) &&
      prevVisibleUidsRef.current.includes(focusedUid) &&
      currentUids.length > 0 &&
      (!document.activeElement ||
        document.activeElement === document.body ||
        !document.body.contains(document.activeElement))
    ) {
      const oldIndex = prevVisibleUidsRef.current.indexOf(focusedUid);
      const nextIndex = Math.min(oldIndex, currentUids.length - 1);
      const nextLink = links[nextIndex];
      if (nextLink) {
        nextLink.focus({ preventScroll: true });
        focusedUidRef.current = nextLink.dataset.workloadUid ?? null;
      }
    }

    prevVisibleUidsRef.current = currentUids;
  }, [computed.rows]);

  // Global shortcut (default i,f6): jump focus between list and inspector.
  // Under 1280 px the list is covered and inert, so keep focus in the inspector (Escape closes).
  const toggleInspectorFocus = useCallback(() => {
    if (!activeSelection) return;
    if (isEditableElement(document.activeElement)) return;
    if (isListCovered) {
      inspectorHeadingRef.current?.focus({ preventScroll: true });
      return;
    }
    const insideInspector = inspectorContainerRef.current?.contains(document.activeElement);
    if (insideInspector) {
      if (!focusRowLink(activeSelection.uid)) {
        listPaneRef.current?.focus({ preventScroll: true });
      }
    } else {
      inspectorHeadingRef.current?.focus({ preventScroll: true });
    }
  }, [activeSelection, focusRowLink, isListCovered]);

  useShortcut('WORKLOAD_INSPECTOR_FOCUS', toggleInspectorFocus, {
    enabled: Boolean(activeSelection),
  });

  // Escape closes the inspector only if nothing higher (Activity panel, menu, dialog, tooltip, search) handles it.
  useEffect(() => {
    if (!activeSelection) return;
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || hasOpenActivity) return;
      const target = event.target as HTMLElement | null;
      if (isEditableElement(target) || hasBlockingLayerAbove(target)) return;
      event.preventDefault();
      closeInspector(true);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeSelection, closeInspector, hasOpenActivity]);

  const handleListClickCapture = useCallback(
    (event: MouseEvent<HTMLDivElement>) => {
      const target = event.target as HTMLElement | null;
      if (!target) return;

      const nameLink = target.closest<HTMLAnchorElement>('a[data-workload-uid]');
      const isModified = event.metaKey || event.ctrlKey || event.shiftKey || event.button === 1;

      if (nameLink) {
        if (isModified) {
          // Stop Link.tsx's openDrawer handler without cancelling the browser's native new-tab action.
          event.stopPropagation();
          return;
        }
        if (event.button !== 0) return;
        const uid = nameLink.dataset.workloadUid;
        const item = uid ? computed.nonPodByUid.get(uid) : undefined;
        if (item) {
          event.preventDefault();
          event.stopPropagation();
          selectItem(item);
        }
        return;
      }

      if (isModified || event.button !== 0) return;
      if (
        target.closest(
          'a, button, input, [role="checkbox"], [role="button"], [role="menuitem"], [role="menu"]'
        )
      ) {
        return;
      }
      const selectionText = window.getSelection?.()?.toString();
      if (selectionText && selectionText.length > 0) return;

      const row = target.closest('tbody tr');
      const rowLink = row?.querySelector<HTMLAnchorElement>('a[data-workload-uid]');
      const uid = rowLink?.dataset.workloadUid;
      const item = uid ? computed.nonPodByUid.get(uid) : undefined;
      if (item) {
        selectItem(item);
        if (isDockedWidth) {
          rowLink?.focus({ preventScroll: true });
        }
      }
    },
    [computed.nonPodByUid, isDockedWidth, selectItem]
  );

  const handleListKeyDown = useCallback(
    (event: KeyboardEvent<HTMLDivElement>) => {
      const target = event.target as HTMLElement | null;
      const nameLink = target?.closest<HTMLAnchorElement>('a[data-workload-uid]');
      if (!nameLink) return;

      if (event.key === 'Enter' && !event.metaKey && !event.ctrlKey && !event.shiftKey) {
        const uid = nameLink.dataset.workloadUid;
        const item = uid ? computed.nonPodByUid.get(uid) : undefined;
        if (item) {
          event.preventDefault();
          event.stopPropagation();
          selectItem(item);
        }
        return;
      }

      if (!activeSelection) return;
      if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;

      const links = Array.from(
        listPaneRef.current?.querySelectorAll<HTMLAnchorElement>('tbody a[data-workload-uid]') ?? []
      );
      const index = links.indexOf(nameLink);
      if (index === -1) return;

      const nextIndex = event.key === 'ArrowDown' ? index + 1 : index - 1;
      if (nextIndex < 0 || nextIndex >= links.length) return;

      event.preventDefault();
      const nextLink = links[nextIndex];
      nextLink.focus();
      const uid = nextLink.dataset.workloadUid;
      const item = uid ? computed.nonPodByUid.get(uid) : undefined;
      if (item) {
        selectItem(item);
      }
    },
    [activeSelection, computed.nonPodByUid, selectItem]
  );

  // Column visibility derives strictly from the list pane's own available width.
  const isTightList = listWidth > 0 && listWidth < 650;
  const hideColumns = useMemo(() => {
    if (listWidth <= 0) return undefined;
    if (listWidth < 650) return ['kind', 'namespace', 'cluster', 'age'];
    if (listWidth < 900) return ['namespace', 'cluster', 'age'];
    if (listWidth < 1040) return ['age'];
    return undefined;
  }, [listWidth]);

  const failedKindsSummary = useMemo(() => {
    const parts: string[] = [];
    for (const [cluster, kinds] of computed.failedKindsByCluster.entries()) {
      const list = [...kinds].join(', ');
      parts.push(cluster ? `${cluster}: ${list}` : list);
    }
    return parts.join('; ');
  }, [computed.failedKindsByCluster]);

  const showHiddenOwnedNote =
    computed.hiddenOwnedCount > 0 && (listWidth === 0 || listWidth >= 980);

  const summaryLine = (
    <Box
      sx={{
        display: 'flex',
        flexWrap: { xs: 'wrap', sm: 'nowrap' },
        alignItems: 'center',
        columnGap: 1,
        rowGap: 0.25,
        minWidth: 0,
        overflow: 'hidden',
        fontSize: '0.8125rem',
        fontVariantNumeric: 'tabular-nums',
      }}
    >
      {computed.rows !== null && (
        <>
          <Box
            component="span"
            title={
              computed.hiddenOwnedCount > 0 && !showHiddenOwnedNote
                ? t('translation|Owned ReplicaSets & Jobs hidden')
                : undefined
            }
            sx={{ color: theme.palette.text.primary, fontWeight: 500, whiteSpace: 'nowrap' }}
          >
            {t('translation|{{ count }} workloads', { count: computed.visibleCount })}
          </Box>
          {computed.failing > 0 && (
            <>
              <Box component="span" aria-hidden="true" sx={{ color: theme.palette.text.secondary }}>
                ·
              </Box>
              <Box
                component="span"
                sx={{ color: theme.palette.error.main, fontWeight: 600, whiteSpace: 'nowrap' }}
              >
                {t('translation|{{ count }} failing', { count: computed.failing })}
              </Box>
            </>
          )}
          {computed.partial > 0 && (
            <>
              <Box component="span" aria-hidden="true" sx={{ color: theme.palette.text.secondary }}>
                ·
              </Box>
              <Box
                component="span"
                sx={{ color: theme.palette.warning.main, fontWeight: 600, whiteSpace: 'nowrap' }}
              >
                {t('translation|{{ count }} partial', { count: computed.partial })}
              </Box>
            </>
          )}
          {computed.starting > 0 && (
            <>
              <Box component="span" aria-hidden="true" sx={{ color: theme.palette.text.secondary }}>
                ·
              </Box>
              <Box
                component="span"
                sx={{ color: theme.palette.text.secondary, whiteSpace: 'nowrap' }}
              >
                {t('translation|{{ count }} starting', { count: computed.starting })}
              </Box>
            </>
          )}
          {showHiddenOwnedNote && (
            <>
              <Box component="span" aria-hidden="true" sx={{ color: theme.palette.text.secondary }}>
                ·
              </Box>
              <Box
                component="span"
                sx={{
                  color: theme.palette.text.secondary,
                  fontSize: '0.75rem',
                  whiteSpace: 'nowrap',
                }}
              >
                {t('translation|Owned ReplicaSets & Jobs hidden')}
              </Box>
            </>
          )}
        </>
      )}
    </Box>
  );

  const chosenUid = activeSelection?.uid;

  return (
    <ChosenUidContext.Provider value={chosenUid}>
      <Box
        sx={{
          display: 'flex',
          height: '100%',
          minHeight: 0,
          position: 'relative',
          overflow: 'hidden',
          mr: { xs: -2, sm: -3 },
          ml: { xs: isSheetWidth && activeSelection ? -2 : 0, sm: 0 },
        }}
      >
        {/* List pane */}
        <Box
          ref={listPaneRef}
          tabIndex={-1}
          onClickCapture={handleListClickCapture}
          onKeyDown={handleListKeyDown}
          onFocusCapture={event => {
            const link = (event.target as HTMLElement | null)?.closest<HTMLAnchorElement>(
              'a[data-workload-uid]'
            );
            if (link?.dataset.workloadUid) {
              focusedUidRef.current = link.dataset.workloadUid;
            }
          }}
          sx={{
            flex: '1 1 0%',
            minWidth: 0,
            height: '100%',
            overflowY: 'auto',
            overflowX: 'hidden',
            pr: activeSelection && isDockedWidth ? 1.5 : { xs: 2, sm: 3 },
            pt: 1.5,
            pb: 3,
            '&:focus': { outline: 'none' },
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
              boxSizing: 'border-box',
              py: 0.75,
              fontSize: '0.8125rem',
              whiteSpace: 'nowrap',
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              alignItems: 'center',
              borderTop: '1px solid transparent',
              cursor: 'pointer',
            },
            '& tbody tr > td .MuiTypography-root': {
              fontSize: 'inherit',
            },
            '& tbody tr > td:last-of-type': {
              textOverflow: 'clip',
              borderRight: '2px solid transparent',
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
            '& tbody tr:has(a[aria-current="true"]) > td': {
              borderTopColor: theme.palette.text.secondary,
              borderBottomColor: theme.palette.text.secondary,
              backgroundColor: theme.palette.action.hover,
            },
            '& tbody tr[data-selected="true"]:has(a[aria-current="true"]) > td': {
              backgroundColor: alpha(theme.palette.primary.main, 0.2),
            },
            '& tbody tr:has(a[aria-current="true"]) > td:last-of-type': {
              borderRightColor: theme.palette.text.primary,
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
                    sx={{
                      color: theme.palette.warning.main,
                      display: 'inline-flex',
                      flexShrink: 0,
                    }}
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
                      ? ` ${t(
                          'translation|Reasons can be missing because Pods could not be read.'
                        )}`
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
            hideColumns={hideColumns}
            title={
              <Box
                sx={{
                  px: { xs: 0, sm: 2 },
                  pb: 1,
                  '& > .MuiGrid-container': {
                    flexWrap: { xs: 'wrap', sm: 'nowrap' },
                  },
                  '& > .MuiGrid-container > .MuiGrid-item:first-of-type': {
                    minWidth: 0,
                    overflow: 'hidden',
                  },
                  '& > .MuiGrid-container > .MuiGrid-item:first-of-type > div': {
                    minWidth: 0,
                  },
                  '& > .MuiGrid-container > .MuiGrid-item:last-of-type': {
                    flexShrink: 0,
                  },
                  ...(isTightList
                    ? {
                        '& .MuiAutocomplete-root': {
                          width: 148,
                          minWidth: 148,
                        },
                      }
                    : {}),
                }}
              >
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
                gridTemplate: isTightList ? 'minmax(84px, 1fr)' : 'minmax(110px, 1.2fr)',
                getValue: item => item.metadata.name,
                render: item => <WorkloadNameCell item={item} />,
              },
              'namespace',
              'cluster',
              {
                id: 'pods',
                label: t('translation|Status'),
                // Give Status room for long Kubernetes reasons (e.g. ProgressDeadlineExceeded) before Name.
                gridTemplate: 'minmax(256px, auto)',
                getValue: item => {
                  const health = computed.healthByItem.get(item) ?? {
                    category: 'healthy' as const,
                  };
                  return formatStatusParts(item, health, t).text;
                },
                sort: (a, b) => sortByHealth(a, b, computed.healthByItem),
                render: item => {
                  const health = computed.healthByItem.get(item) ?? {
                    category: 'healthy' as const,
                  };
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

        {/* Scrim over the list pane only between 600 and 1279 px */}
        {activeSelection && !isDockedWidth && !isSheetWidth && (
          <Box
            data-testid="workload-inspector-scrim"
            aria-hidden="true"
            onClick={() => closeInspector(true)}
            sx={{
              position: 'absolute',
              inset: 0,
              zIndex: 2,
              backgroundColor: alpha(
                theme.palette.common.black,
                theme.palette.mode === 'dark' ? 0.55 : 0.25
              ),
            }}
          />
        )}

        {/* Inspector panel */}
        {activeSelection && (
          <Box
            ref={inspectorContainerRef}
            sx={
              isDockedWidth
                ? {
                    width: `${INSPECTOR_WIDTH_PX}px`,
                    flexShrink: 0,
                    height: '100%',
                    borderLeft: '1px solid',
                    borderColor: 'divider',
                    overflow: 'hidden',
                  }
                : isSheetWidth
                ? {
                    position: 'absolute',
                    inset: 0,
                    width: '100%',
                    height: '100%',
                    zIndex: 3,
                    overflow: 'hidden',
                  }
                : {
                    position: 'absolute',
                    top: 0,
                    right: 0,
                    bottom: 0,
                    width: `${INSPECTOR_WIDTH_PX}px`,
                    maxWidth: '100%',
                    zIndex: 3,
                    borderLeft: '1px solid',
                    borderColor: 'divider',
                    overflow: 'hidden',
                  }
            }
          >
            <WorkloadInspector
              item={activeSelection.item}
              health={activeSelection.health}
              pods={activeSelection.pods}
              podsWereRead={activeSelection.podsWereRead}
              multiCluster={multiCluster}
              isDeleted={activeSelection.isDeleted}
              showBack={isSheetWidth}
              onClose={() => closeInspector(true)}
              headingRef={inspectorHeadingRef}
            />
          </Box>
        )}
      </Box>
    </ChosenUidContext.Provider>
  );
}
