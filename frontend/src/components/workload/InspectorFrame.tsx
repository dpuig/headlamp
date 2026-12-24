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
import { alpha, type SxProps, type Theme, useTheme } from '@mui/material/styles';
import useMediaQuery from '@mui/material/useMediaQuery';
import {
  type KeyboardEvent,
  type MouseEvent,
  type ReactNode,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { getCluster } from '../../lib/cluster';
import { labelSelectorToQuery, useSelectedClusters } from '../../lib/k8s';
import CronJob from '../../lib/k8s/cronJob';
import Job from '../../lib/k8s/job';
import JobSet from '../../lib/k8s/jobSet';
import type { KubeObject } from '../../lib/k8s/KubeObject';
import LeaderWorkerSet, { LEADER_WORKER_SET_NAME_LABEL } from '../../lib/k8s/leaderWorkerSet';
import Pod from '../../lib/k8s/pod';
import type { Workload } from '../../lib/k8s/Workload';
import { getWorkloadHealth, type WorkloadHealth } from '../../lib/k8s/workloadHealth';
import { useShortcut } from '../../lib/useShortcut';
import { useTypedSelector } from '../../redux/hooks';
import {
  getKubeObjectLinkKey,
  KubeObjectLinkContext,
  type KubeObjectLinkContextValue,
} from './inspectorLinkContext';
import WorkloadInspector from './WorkloadInspector';

const INSPECTOR_WIDTH_PX = 448;
const SELECTION_SETTLE_MS = 250;
const HEALTH_REFRESH_MS = 60 * 1000;

const INSPECTABLE_WORKLOAD_KINDS = new Set([
  'Deployment',
  'StatefulSet',
  'DaemonSet',
  'ReplicaSet',
  'Job',
  'CronJob',
  'JobSet',
  'LeaderWorkerSet',
]);

export function getWorkloadKey(item: Workload): string {
  return getKubeObjectLinkKey(item);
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

function isVisibleLayer(el: HTMLElement): boolean {
  const ownStyle = window.getComputedStyle(el);
  if (
    ownStyle.display === 'none' ||
    ownStyle.visibility === 'hidden' ||
    ownStyle.visibility === 'collapse'
  ) {
    return false;
  }

  for (let node: HTMLElement | null = el; node; node = node.parentElement) {
    if (
      node.hidden ||
      node.getAttribute('aria-hidden') === 'true' ||
      node.hasAttribute('inert') ||
      (node as HTMLElement & { inert?: boolean }).inert
    ) {
      return false;
    }
    if (node !== el) {
      const style = window.getComputedStyle(node);
      if (style.display === 'none') {
        return false;
      }
      if (
        (style.visibility === 'hidden' || style.visibility === 'collapse') &&
        el.style.visibility !== 'visible'
      ) {
        return false;
      }
    }
  }
  return true;
}

function hasBlockingLayerAbove(target: HTMLElement | null): boolean {
  const targetLayer = target?.closest<HTMLElement>(
    '[role="menu"], [role="dialog"], [role="listbox"], [role="tooltip"], .MuiMenu-root, .MuiPopover-root, .MuiDialog-root, .find-widget'
  );
  if (targetLayer && isVisibleLayer(targetLayer)) {
    return true;
  }
  const layers = document.querySelectorAll<HTMLElement>(
    '[role="menu"], [role="dialog"], [role="listbox"], .MuiModal-root:not([aria-hidden="true"]), .find-widget.visible'
  );
  for (const layer of layers) {
    if (isVisibleLayer(layer)) {
      return true;
    }
  }
  return false;
}

function getRowLinkUid(link: HTMLAnchorElement): string | undefined {
  return link.dataset.inspectorUid || link.dataset.workloadUid;
}

const ROW_LINK_SELECTOR = 'tbody a[data-inspector-uid], tbody a[data-workload-uid]';

export interface InspectorSelection {
  uid: string;
  item: Workload;
  health: WorkloadHealth;
  pods?: Pod[];
  podsWereRead?: boolean;
  multiCluster?: boolean;
  isDeleted?: boolean;
}

export interface InspectorFrameProps {
  selected: InspectorSelection | null;
  onSelectItem: (item: Workload) => void;
  onClose: () => void;
  getItemByUid?: (uid: string) => Workload | undefined;
  canInspect?: (item: KubeObject) => boolean;
  onListWidthChange?: (width: number) => void;
  listPaneSx?: SxProps<Theme>;
  rowsKey?: unknown;
  children: ReactNode;
}

/**
 * Shared split/overlay/sheet frame around WorkloadInspector, used by both
 * Workloads > All (`WorkloadList`) and the single-kind workload list tabs.
 */
export function InspectorFrame({
  selected,
  onSelectItem,
  onClose,
  getItemByUid,
  canInspect,
  onListWidthChange,
  listPaneSx,
  rowsKey,
  children,
}: InspectorFrameProps) {
  const theme = useTheme();
  const isDockedWidth = useMediaQuery('(min-width:1280px)');
  const isSheetWidth = useMediaQuery('(max-width:599.95px)');
  const focusRingColor =
    theme.palette.link?.color ?? theme.palette.link?.main ?? theme.palette.primary.main;
  const hasOpenActivity = useTypedSelector(state =>
    Object.values(state.activity?.activities ?? {}).some(activity => !activity.minimized)
  );

  const listPaneRef = useRef<HTMLDivElement | null>(null);
  const inspectorContainerRef = useRef<HTMLDivElement | null>(null);
  const inspectorHeadingRef = useRef<HTMLHeadingElement | null>(null);
  const focusedUidRef = useRef<string | null>(null);
  const prevVisibleUidsRef = useRef<string[]>([]);
  const registeredItemsRef = useRef<Map<string, Workload>>(new Map());

  const lookupItem = useCallback(
    (uid: string | undefined): Workload | undefined => {
      if (!uid) return undefined;
      return getItemByUid?.(uid) ?? registeredItemsRef.current.get(uid);
    },
    [getItemByUid]
  );

  useEffect(() => {
    if (!onListWidthChange) return;
    const el = listPaneRef.current;
    if (!el) return;
    const measure = () => onListWidthChange(el.clientWidth);
    measure();
    if (typeof ResizeObserver !== 'undefined') {
      const observer = new ResizeObserver(entries => {
        const entry = entries[0];
        if (!entry) return;
        onListWidthChange(Math.round(entry.contentRect.width));
      });
      observer.observe(el);
      return () => observer.disconnect();
    }
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, [onListWidthChange]);

  const focusRowLink = useCallback((uid: string) => {
    const links = listPaneRef.current?.querySelectorAll<HTMLAnchorElement>(ROW_LINK_SELECTOR);
    if (!links) return false;
    for (const link of links) {
      if (getRowLinkUid(link) === uid) {
        link.focus({ preventScroll: true });
        return true;
      }
    }
    return false;
  }, []);

  const closeInspector = useCallback(
    (restoreFocus: boolean) => {
      const uidToFocus = selected?.uid;
      onClose();
      if (restoreFocus && uidToFocus) {
        window.requestAnimationFrame(() => {
          focusRowLink(uidToFocus);
        });
        if (listPaneRef.current) {
          (listPaneRef.current as HTMLElement & { inert: boolean }).inert = false;
        }
        focusRowLink(uidToFocus);
      }
    },
    [focusRowLink, onClose, selected?.uid]
  );

  const isListCovered = Boolean(selected) && !isDockedWidth;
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
  }, [isListCovered, selected?.uid]);

  useEffect(() => {
    const links = Array.from(
      listPaneRef.current?.querySelectorAll<HTMLAnchorElement>(ROW_LINK_SELECTOR) ?? []
    );
    const currentUids = links.map(l => getRowLinkUid(l) ?? '');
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
        focusedUidRef.current = getRowLinkUid(nextLink) ?? null;
      }
    }

    prevVisibleUidsRef.current = currentUids;
  }, [rowsKey]);

  const toggleInspectorFocus = useCallback(() => {
    if (!selected) return;
    if (isEditableElement(document.activeElement)) return;
    if (isListCovered) {
      inspectorHeadingRef.current?.focus({ preventScroll: true });
      return;
    }
    const insideInspector = inspectorContainerRef.current?.contains(document.activeElement);
    if (insideInspector) {
      if (!focusRowLink(selected.uid)) {
        listPaneRef.current?.focus({ preventScroll: true });
      }
    } else {
      inspectorHeadingRef.current?.focus({ preventScroll: true });
    }
  }, [selected, focusRowLink, isListCovered]);

  useShortcut('WORKLOAD_INSPECTOR_FOCUS', toggleInspectorFocus, {
    enabled: Boolean(selected),
  });

  useEffect(() => {
    if (!selected) return;
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || hasOpenActivity) return;
      const target = event.target as HTMLElement | null;
      if (isEditableElement(target) || hasBlockingLayerAbove(target)) return;
      event.preventDefault();
      closeInspector(true);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [selected, closeInspector, hasOpenActivity]);

  const handleListClickCapture = useCallback(
    (event: MouseEvent<HTMLDivElement>) => {
      const target = event.target as HTMLElement | null;
      if (!target) return;

      const isModified = event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0;
      if (isModified) return;

      // Links, buttons, inputs, checkboxes and menus handle their own clicks (KubeObjectLink handles name links).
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
      const rowLink = row?.querySelector<HTMLAnchorElement>(
        'a[data-inspector-uid], a[data-workload-uid]'
      );
      const item = rowLink ? lookupItem(getRowLinkUid(rowLink)) : undefined;
      if (item) {
        onSelectItem(item);
        if (isDockedWidth) {
          rowLink?.focus({ preventScroll: true });
        }
      }
    },
    [isDockedWidth, lookupItem, onSelectItem]
  );

  const handleListKeyDown = useCallback(
    (event: KeyboardEvent<HTMLDivElement>) => {
      const target = event.target as HTMLElement | null;
      const nameLink = target?.closest<HTMLAnchorElement>(
        'a[data-inspector-uid], a[data-workload-uid]'
      );
      if (!nameLink) return;

      if (event.key === 'Enter' && !event.metaKey && !event.ctrlKey && !event.shiftKey) {
        const item = lookupItem(getRowLinkUid(nameLink));
        if (item) {
          event.preventDefault();
          event.stopPropagation();
          onSelectItem(item);
        }
        return;
      }

      if (!selected) return;
      if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;

      const links = Array.from(
        listPaneRef.current?.querySelectorAll<HTMLAnchorElement>(ROW_LINK_SELECTOR) ?? []
      );
      const index = links.indexOf(nameLink);
      if (index === -1) return;

      const nextIndex = event.key === 'ArrowDown' ? index + 1 : index - 1;
      if (nextIndex < 0 || nextIndex >= links.length) return;

      event.preventDefault();
      const nextLink = links[nextIndex];
      nextLink.focus();
      const item = lookupItem(getRowLinkUid(nextLink));
      if (item) {
        onSelectItem(item);
      }
    },
    [lookupItem, onSelectItem, selected]
  );

  const canInspectItem = useCallback(
    (item: KubeObject) =>
      canInspect ? canInspect(item) : INSPECTABLE_WORKLOAD_KINDS.has(item.kind),
    [canInspect]
  );

  const registerLink = useCallback((uid: string, item: KubeObject) => {
    registeredItemsRef.current.set(uid, item as Workload);
    return () => {
      if (registeredItemsRef.current.get(uid) === item) {
        registeredItemsRef.current.delete(uid);
      }
    };
  }, []);

  const linkContextValue = useMemo<KubeObjectLinkContextValue>(
    () => ({
      onSelect: item => onSelectItem(item as Workload),
      selectedUid: selected?.uid,
      canInspect: canInspectItem,
      registerLink,
    }),
    [canInspectItem, onSelectItem, registerLink, selected?.uid]
  );

  return (
    <Box
      sx={{
        display: 'flex',
        height: '100%',
        minHeight: 0,
        position: 'relative',
        overflow: 'hidden',
        mr: { xs: -2, sm: -3 },
        ml: { xs: isSheetWidth && selected ? -2 : 0, sm: 0 },
      }}
    >
      {/* List pane */}
      <KubeObjectLinkContext.Provider value={linkContextValue}>
        <Box
          ref={listPaneRef}
          tabIndex={-1}
          onClickCapture={handleListClickCapture}
          onKeyDown={handleListKeyDown}
          onFocusCapture={event => {
            const link = (event.target as HTMLElement | null)?.closest<HTMLAnchorElement>(
              'a[data-inspector-uid], a[data-workload-uid]'
            );
            const uid = link ? getRowLinkUid(link) : undefined;
            if (uid) {
              focusedUidRef.current = uid;
            }
          }}
          sx={[
            {
              flex: '1 1 0%',
              minWidth: 0,
              height: '100%',
              overflowY: 'auto',
              overflowX: 'hidden',
              pr: selected && isDockedWidth ? 1.5 : { xs: 2, sm: 3 },
              '&:focus': { outline: 'none' },
              '& .MuiTableContainer-root': {
                overflowX: 'auto',
                maxWidth: '100%',
              },
              '& tbody tr > td': {
                borderTop: '1px solid transparent',
                cursor: 'pointer',
              },
              '& tbody tr > td:last-of-type': {
                borderRight: '2px solid transparent',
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
            },
            ...(Array.isArray(listPaneSx) ? listPaneSx : listPaneSx ? [listPaneSx] : []),
          ]}
        >
          {children}
        </Box>
      </KubeObjectLinkContext.Provider>

      {/* Scrim over the list pane only between 600 and 1279 px */}
      {selected && !isDockedWidth && !isSheetWidth && (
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
      {selected && (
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
            key={selected.uid}
            item={selected.item}
            health={selected.health}
            pods={selected.pods}
            podsWereRead={selected.podsWereRead}
            multiCluster={selected.multiCluster}
            isDeleted={selected.isDeleted}
            showBack={isSheetWidth}
            onClose={() => closeInspector(true)}
            headingRef={inspectorHeadingRef}
          />
        </Box>
      )}
    </Box>
  );
}

function getWorkloadPodSelector(item: Workload): string | null {
  if (CronJob.isClassOf(item)) return null;
  if (JobSet.isClassOf(item)) {
    return `jobset.sigs.k8s.io/jobset-name=${item.metadata.name}`;
  }
  if (LeaderWorkerSet.isClassOf(item)) {
    return `${LEADER_WORKER_SET_NAME_LABEL}=${item.metadata.name}`;
  }
  const spec = (item as { spec?: { selector?: any } }).spec;
  if (Job.isClassOf(item) && !spec?.selector) {
    return `batch.kubernetes.io/job-name=${item.metadata.name}`;
  }
  if (!spec?.selector) return null;
  const query = labelSelectorToQuery(spec.selector);
  return query || null;
}

interface LiveStateUpdate {
  uid: string;
  item: Workload;
  pods?: Pod[];
  podsWereRead: boolean;
  isDeleted: boolean;
}

function LiveWorkloadPods({
  cluster,
  namespace,
  labelSelector,
  onPodsUpdate,
}: {
  cluster: string;
  namespace: string;
  labelSelector: string;
  onPodsUpdate: (pods: Pod[] | undefined, podsWereRead: boolean) => void;
}) {
  const podsList = Pod.useList({
    cluster,
    namespace,
    labelSelector,
  });

  const podsWereRead = !podsList.isError;
  const pods = !podsList.isError && podsList.items !== null ? podsList.items : undefined;

  useEffect(() => {
    onPodsUpdate(pods, podsWereRead);
  }, [onPodsUpdate, pods, podsWereRead]);

  return null;
}

/**
 * Mounted only after the 250 ms settle for the currently chosen item on a single-kind page.
 * Keeps the item live via its kind's `useGet` (seeded with the list item so the watch
 * handshake runs one authoritative GET instead of two) and reads its pods via `Pod.useList`
 * so the Details tab's `OwnedPodsSection` shares the same query cache.
 */
function LiveWorkloadSubscription({
  item,
  uid,
  onUpdate,
}: {
  item: Workload;
  uid: string;
  onUpdate: (state: LiveStateUpdate) => void;
}) {
  const itemClass = item._class() as typeof KubeObject;
  const cluster = item.cluster || getCluster() || '';
  const namespace = item.metadata.namespace;
  const name = item.metadata.name;
  const originalUid = item.metadata.uid;

  const liveRes = itemClass.useGet(name, namespace, { cluster, initialData: item });
  const wasReadRef = useRef(false);
  const lastKnownRef = useRef<Workload>(item);

  const liveObj = liveRes.data as Workload | null | undefined;
  const uidMismatch = Boolean(
    liveObj && originalUid && liveObj.metadata?.uid && liveObj.metadata.uid !== originalUid
  );

  if (liveObj && !uidMismatch) {
    wasReadRef.current = true;
    lastKnownRef.current = liveObj;
  }

  const isDeleted =
    liveRes.error?.status === 404 ||
    uidMismatch ||
    (wasReadRef.current && liveRes.isSuccess && liveObj === null);

  const displayItem = lastKnownRef.current;
  const labelSelector = useMemo(() => getWorkloadPodSelector(displayItem), [displayItem]);

  const [podsState, setPodsState] = useState<{ pods?: Pod[]; podsWereRead: boolean }>({
    pods: undefined,
    podsWereRead: true,
  });

  const handlePodsUpdate = useCallback((nextPods: Pod[] | undefined, nextPodsWereRead: boolean) => {
    setPodsState(prev =>
      prev.pods === nextPods && prev.podsWereRead === nextPodsWereRead
        ? prev
        : { pods: nextPods, podsWereRead: nextPodsWereRead }
    );
  }, []);

  const canReadPods = Boolean(labelSelector && namespace);
  const podsWereRead = canReadPods ? podsState.podsWereRead : true;
  const pods = canReadPods ? podsState.pods : undefined;

  useEffect(() => {
    onUpdate({
      uid,
      item: displayItem,
      pods,
      podsWereRead,
      isDeleted,
    });
  }, [displayItem, isDeleted, onUpdate, pods, podsWereRead, uid]);

  return canReadPods ? (
    <LiveWorkloadPods
      cluster={cluster}
      namespace={namespace!}
      labelSelector={labelSelector!}
      onPodsUpdate={handlePodsUpdate}
    />
  ) : null;
}

/**
 * Wraps a single-kind workload list page in the sections layout.
 * Uses `KubeObjectLinkContext` (through `InspectorFrame`) so plain clicks open
 * `WorkloadInspector`, and keeps the chosen item and its pods live after 250 ms.
 */
export function WorkloadKindInspectorFrame({ children }: { children: ReactNode }) {
  const selectedClusters = useSelectedClusters();
  const multiCluster = selectedClusters.length > 1;

  const [selected, setSelected] = useState<{ uid: string; item: Workload } | null>(null);
  const [settledUid, setSettledUid] = useState<string | null>(null);
  const [liveState, setLiveState] = useState<LiveStateUpdate | null>(null);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), HEALTH_REFRESH_MS);
    return () => window.clearInterval(id);
  }, []);

  // Schedule the settle timer in a layout effect so it registers before WorkloadInspector's
  // passive settle effect, allowing LiveWorkloadSubscription to seed useGet before Details mounts.
  useLayoutEffect(() => {
    const uid = selected?.uid ?? null;
    if (!uid) {
      setSettledUid(null);
      return;
    }
    setSettledUid(prev => (prev === uid ? prev : null));
    const timer = window.setTimeout(() => setSettledUid(uid), SELECTION_SETTLE_MS);
    return () => window.clearTimeout(timer);
  }, [selected?.uid]);

  const handleSelectItem = useCallback((item: Workload) => {
    const uid = getWorkloadKey(item);
    setSelected({ uid, item });
    setLiveState(prev => (prev?.uid === uid ? prev : null));
  }, []);

  const handleClose = useCallback(() => {
    setSelected(null);
    setSettledUid(null);
    setLiveState(null);
  }, []);

  const handleLiveUpdate = useCallback((next: LiveStateUpdate) => {
    setLiveState(prev => {
      if (
        prev &&
        prev.uid === next.uid &&
        prev.item === next.item &&
        prev.pods === next.pods &&
        prev.podsWereRead === next.podsWereRead &&
        prev.isDeleted === next.isDeleted
      ) {
        return prev;
      }
      return next;
    });
  }, []);

  const selection = useMemo<InspectorSelection | null>(() => {
    if (!selected) return null;
    const live = liveState?.uid === selected.uid ? liveState : null;
    const item = live?.item ?? selected.item;
    const pods = live?.pods;
    const podsWereRead = live ? live.podsWereRead : true;
    const isDeleted = live?.isDeleted ?? false;
    const health = getWorkloadHealth(item, {
      pods: podsWereRead ? pods : undefined,
      now,
    });
    return {
      uid: selected.uid,
      item,
      health,
      pods,
      podsWereRead,
      multiCluster,
      isDeleted,
    };
  }, [liveState, multiCluster, now, selected]);

  return (
    <>
      {selected && settledUid === selected.uid && (
        <LiveWorkloadSubscription
          key={selected.uid}
          uid={selected.uid}
          item={selected.item}
          onUpdate={handleLiveUpdate}
        />
      )}
      <InspectorFrame selected={selection} onSelectItem={handleSelectItem} onClose={handleClose}>
        {children}
      </InspectorFrame>
    </>
  );
}

export default InspectorFrame;
