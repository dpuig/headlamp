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

import { ThemeProvider } from '@mui/material/styles';
import { configureStore } from '@reduxjs/toolkit';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import App from '../../App';
import { ApiError } from '../../lib/k8s/api/v2/ApiError';
import type { QueryListResponse } from '../../lib/k8s/api/v2/hooks';
import CronJob from '../../lib/k8s/cronJob';
import DaemonSet from '../../lib/k8s/daemonSet';
import Deployment from '../../lib/k8s/deployment';
import Job from '../../lib/k8s/job';
import JobSet from '../../lib/k8s/jobSet';
import LeaderWorkerSet from '../../lib/k8s/leaderWorkerSet';
import Pod from '../../lib/k8s/pod';
import ReplicaSet from '../../lib/k8s/replicaSet';
import StatefulSet from '../../lib/k8s/statefulSet';
import type { Workload } from '../../lib/k8s/Workload';
import { createMuiTheme } from '../../lib/themes';
import { setConfig } from '../../redux/configSlice';
import { setDetailDrawerEnabled } from '../../redux/drawerModeSlice';
import { setNamespaceFilter } from '../../redux/filterSlice';
import reducers from '../../redux/reducers/reducers';
import { TestContext } from '../../test';
import { Activity } from '../activity/Activity';
import { activitySlice } from '../activity/activitySlice';
import { setTheme, themeSlice } from '../App/themeSlice';
import SectionTabs from '../SectionsLayout/SectionTabs';
import { TabStatusProvider } from '../SectionsLayout/TabStatus';
import type { SidebarItemProps } from '../Sidebar';
import { DefaultSidebars, setSidebarSelected } from '../Sidebar/sidebarSlice';
import { useSidebarItems } from '../Sidebar/useSidebarItems';
import Overview from './Overview';
import WorkloadList, { type WorkloadListSource } from './WorkloadList';

// The whole app has to load first, because of a circular import.
// eslint-disable-next-line no-unused-vars
const DontDeleteMe = App;

vi.mock('../Sidebar/useSidebarItems', () => ({ useSidebarItems: vi.fn() }));
vi.mock('../common/Resource/LogsButton', async () => {
  const actual = await vi.importActual<typeof import('../common/Resource/LogsButton')>(
    '../common/Resource/LogsButton'
  );
  return {
    ...actual,
    WorkloadLogs: ({ item }: { item: Workload }) => (
      <div data-testid="mock-workload-logs">Logs for {item.metadata.name}</div>
    ),
  };
});
vi.mock('../common/ObjectEventList', () => ({
  default: ({ object }: { object: Workload }) => (
    <div data-testid="mock-events">Events for {object.metadata.name}</div>
  ),
}));
vi.mock('../resourceMap/details/KubeNodeDetails', () => ({
  KubeObjectDetails: ({ resource }: { resource: Workload }) => (
    <div data-testid="mock-details">Details for {resource.metadata.name}</div>
  ),
}));
vi.mock('../common/Resource/EditorDialog', () => ({
  default: ({ item, onSave }: { item: any; onSave: any }) => (
    <div data-testid="mock-yaml" data-readonly={String(onSave === null)}>
      YAML for {item?.metadata?.name}
    </div>
  ),
}));

const OLD = '2026-01-01T02:00:00Z';

let nextUid = 0;

function make<T extends Workload>(
  Class: new (json: any, cluster?: string) => T,
  kind: string,
  {
    name,
    namespace = 'default',
    cluster = 'prod-eu',
    uid = `uid-${nextUid++}`,
    ownerReferences,
    spec = {},
    status = {},
    creationTimestamp = OLD,
  }: {
    name?: string;
    namespace?: string;
    cluster?: string;
    uid?: string;
    ownerReferences?: any[];
    spec?: any;
    status?: any;
    creationTimestamp?: string;
  } = {}
): T {
  return new Class(
    {
      kind,
      metadata: {
        name: name ?? uid,
        namespace,
        uid,
        generation: 1,
        creationTimestamp,
        ...(ownerReferences ? { ownerReferences } : {}),
      },
      spec,
      status,
    },
    cluster
  );
}

const ownerRef = (kind: string, uid: string) => [
  { apiVersion: 'apps/v1', kind, name: uid, uid, controller: true },
];

type ClusterSpec = {
  items?: Workload[];
  error?: ApiError;
  loading?: boolean;
};

function makeList(
  clusters: Record<string, ClusterSpec>
): QueryListResponse<any, Workload, ApiError> {
  const clusterResults: Record<string, QueryListResponse<any, Workload, ApiError>> = {};
  const allItems: Workload[] = [];
  const allErrors: ApiError[] = [];
  let anyLoading = false;
  let allSuccess = true;

  for (const [cluster, spec] of Object.entries(clusters)) {
    if (spec.loading) {
      anyLoading = true;
      allSuccess = false;
      continue;
    }
    if (spec.error) {
      spec.error.cluster ??= cluster;
      allErrors.push(spec.error);
      allSuccess = false;
      continue;
    }
    const items = spec.items ?? [];
    allItems.push(...items);
    clusterResults[cluster] = {
      data: { list: { items } },
      items,
      error: null,
      errors: null,
      isError: false,
      isLoading: false,
      isFetching: false,
      isSuccess: true,
      status: 'success',
      hasCompleteSnapshot: true,
    };
  }

  return {
    data: anyLoading ? null : allItems,
    items: anyLoading && allItems.length === 0 ? null : allItems,
    clusterResults,
    error: allErrors[0] ?? null,
    errors: allErrors.length > 0 ? allErrors : null,
    isError: allErrors.length > 0,
    isLoading: anyLoading,
    isFetching: anyLoading,
    isSuccess: allSuccess,
    status: allErrors.length > 0 ? 'error' : allSuccess ? 'success' : 'pending',
    hasCompleteSnapshot: !anyLoading && allErrors.length === 0,
    *[Symbol.iterator]() {
      yield anyLoading && allItems.length === 0 ? null : allItems;
      yield allErrors[0] ?? null;
    },
  } as any;
}

function buildSources(
  overrides: Partial<Record<string, QueryListResponse<any, Workload, ApiError>>>,
  defaultClusters: string[] = ['prod-eu']
): WorkloadListSource[] {
  const empty = makeList(Object.fromEntries(defaultClusters.map(c => [c, { items: [] }])));
  const defs: Array<{ kind: string; tabName: string; label: string; optional?: boolean }> = [
    { kind: Pod.className, tabName: 'Pods', label: 'Pods' },
    { kind: Deployment.className, tabName: 'Deployments', label: 'Deployments' },
    { kind: StatefulSet.className, tabName: 'StatefulSets', label: 'Stateful Sets' },
    { kind: DaemonSet.className, tabName: 'DaemonSets', label: 'Daemon Sets' },
    { kind: ReplicaSet.className, tabName: 'ReplicaSets', label: 'Replica Sets' },
    { kind: Job.className, tabName: 'Jobs', label: 'Jobs' },
    { kind: CronJob.className, tabName: 'CronJobs', label: 'Cron Jobs' },
    { kind: JobSet.className, tabName: 'JobSets', label: 'Job Sets', optional: true },
    {
      kind: LeaderWorkerSet.className,
      tabName: 'LeaderWorkerSets',
      label: 'Leader Worker Sets',
      optional: true,
    },
  ];
  return defs.map(d => ({
    ...d,
    list: overrides[d.kind] ?? empty,
  }));
}

const entry = (name: string, label = name, subList?: SidebarItemProps[]): SidebarItemProps => ({
  name,
  label,
  url: `/${name}`,
  ...(subList ? { subList } : {}),
});

const workloadsMenu: SidebarItemProps[] = [
  entry('workloads', 'Workloads', [
    entry('Pods', 'Pods'),
    entry('Deployments', 'Deployments'),
    entry('StatefulSets', 'Stateful Sets'),
    entry('DaemonSets', 'Daemon Sets'),
    entry('ReplicaSets', 'Replica Sets'),
    entry('Jobs', 'Jobs'),
    entry('CronJobs', 'Cron Jobs'),
    entry('JobSets', 'Job Sets'),
    entry('LeaderWorkerSets', 'Leader Worker Sets'),
  ]),
];

function renderWithTabs(
  sources: WorkloadListSource[],
  {
    clusters = ['prod-eu'],
    namespaces = [],
    showPage = true,
  }: { clusters?: string[]; namespaces?: string[]; showPage?: boolean } = {}
) {
  vi.mocked(useSidebarItems).mockReturnValue(workloadsMenu);
  const store = configureStore({ reducer: reducers });
  store.dispatch(
    setConfig({
      clusters: Object.fromEntries(
        clusters.map(name => [name, { name, auth_type: '', meta_data: {} }])
      ),
    })
  );
  store.dispatch(setSidebarSelected({ item: 'workloads', sidebar: DefaultSidebars.IN_CLUSTER }));
  store.dispatch(setNamespaceFilter(namespaces));

  const clusterParam = clusters.join('+');
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const tree = (visible: boolean, currentSources: WorkloadListSource[]) => (
    <QueryClientProvider client={queryClient}>
      <TestContext store={store} routerMap={{ cluster: clusterParam }} urlPrefix="/c">
        <ThemeProvider theme={createMuiTheme({ name: 'Test', layout: 'sections' })}>
          <TabStatusProvider>
            <SectionTabs />
            {visible ? <WorkloadList sources={currentSources} /> : <div data-testid="other-page" />}
          </TabStatusProvider>
        </ThemeProvider>
      </TestContext>
    </QueryClientProvider>
  );

  const rendered = render(tree(showPage, sources));
  return {
    ...rendered,
    store,
    rerenderVisible: (visible: boolean) => rendered.rerender(tree(visible, sources)),
    rerenderSources: (nextSources: WorkloadListSource[]) =>
      rendered.rerender(tree(showPage, nextSources)),
  };
}

beforeEach(() => {
  localStorage.clear();
});

describe('WorkloadList', () => {
  it('shows a 1/1 deployment whose new rollout cannot start as partial with reason above healthy rows', () => {
    const healthyDep = make(Deployment, 'Deployment', {
      name: 'aaa-healthy-web',
      uid: 'dep-healthy',
      spec: { replicas: 2 },
      status: { observedGeneration: 1, replicas: 2, updatedReplicas: 2, readyReplicas: 2 },
    });
    const stuckDep = make(Deployment, 'Deployment', {
      name: 'zzz-stuck-rollout',
      uid: 'dep-stuck',
      spec: { replicas: 1 },
      status: { observedGeneration: 1, replicas: 2, updatedReplicas: 1, readyReplicas: 1 },
    });
    const stuckRs = make(ReplicaSet, 'ReplicaSet', {
      name: 'zzz-stuck-rollout-new',
      uid: 'rs-stuck',
      ownerReferences: ownerRef('Deployment', 'dep-stuck'),
      spec: { replicas: 1 },
      status: { readyReplicas: 0 },
    });
    const stuckPod = make(Pod, 'Pod', {
      name: 'zzz-stuck-rollout-new-abc',
      uid: 'pod-stuck',
      ownerReferences: ownerRef('ReplicaSet', 'rs-stuck'),
      status: {
        phase: 'Pending',
        containerStatuses: [
          {
            name: 'app',
            ready: false,
            state: { waiting: { reason: 'ErrImagePull' } },
          },
        ],
      },
    });

    const sources = buildSources({
      Deployment: makeList({ 'prod-eu': { items: [healthyDep, stuckDep] } }),
      ReplicaSet: makeList({ 'prod-eu': { items: [stuckRs] } }),
      Pod: makeList({ 'prod-eu': { items: [stuckPod] } }),
    });

    renderWithTabs(sources);

    const rows = screen.getAllByRole('row').slice(1);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toHaveTextContent('zzz-stuck-rollout');
    expect(rows[0]).toHaveTextContent('1/1');
    expect(rows[0]).toHaveTextContent('ErrImagePull');
    expect(rows[0].querySelector('[data-health="degraded"]')).not.toBeNull();
    expect(rows[1]).toHaveTextContent('aaa-healthy-web');
    expect(rows[1]).toHaveTextContent('2/2');
    expect(screen.getByText(/^1 partial$/i)).toBeInTheDocument();
    const tabs = screen.getByRole('navigation', { name: 'Workloads' });
    expect(
      within(tabs).getByRole('link', { name: 'Deployments, 2, 1 partial' })
    ).toBeInTheDocument();
  });

  it('hides an owned ReplicaSet when its Deployment is listed, and shows it when Deployments cannot be read', () => {
    const dep = make(Deployment, 'Deployment', {
      name: 'api',
      uid: 'dep-api',
      spec: { replicas: 1 },
      status: { observedGeneration: 1, replicas: 1, updatedReplicas: 1, readyReplicas: 1 },
    });
    const rs = make(ReplicaSet, 'ReplicaSet', {
      name: 'api-7f8a',
      uid: 'rs-api',
      ownerReferences: ownerRef('Deployment', 'dep-api'),
      spec: { replicas: 1 },
      status: { readyReplicas: 1 },
    });

    const withDep = renderWithTabs(
      buildSources({
        Deployment: makeList({ 'prod-eu': { items: [dep] } }),
        ReplicaSet: makeList({ 'prod-eu': { items: [rs] } }),
      })
    );
    expect(screen.getByText('api')).toBeInTheDocument();
    expect(screen.queryByText('api-7f8a')).not.toBeInTheDocument();
    expect(screen.getByText(/Owned ReplicaSets & Jobs hidden/i)).toBeInTheDocument();
    withDep.unmount();

    renderWithTabs(
      buildSources({
        Deployment: makeList({
          'prod-eu': { error: new ApiError('Forbidden', { status: 403, cluster: 'prod-eu' }) },
        }),
        ReplicaSet: makeList({ 'prod-eu': { items: [rs] } }),
      })
    );
    expect(screen.getByText('api-7f8a')).toBeInTheDocument();
  });

  it('shows lock and dash for a refused list, nothing for an absent optional kind (404), and never 0', () => {
    const dep = make(Deployment, 'Deployment', {
      name: 'web',
      uid: 'dep-web',
      spec: { replicas: 1 },
      status: { observedGeneration: 1, replicas: 1, updatedReplicas: 1, readyReplicas: 1 },
    });

    renderWithTabs(
      buildSources({
        Deployment: makeList({ 'prod-eu': { items: [dep] } }),
        DaemonSet: makeList({
          'prod-eu': { error: new ApiError('Forbidden', { status: 403, cluster: 'prod-eu' }) },
        }),
        JobSet: makeList({
          'prod-eu': { error: new ApiError('Not Found', { status: 404, cluster: 'prod-eu' }) },
        }),
        LeaderWorkerSet: makeList({
          'prod-eu': { error: new ApiError('Not Found', { status: 404, cluster: 'prod-eu' }) },
        }),
      })
    );

    const tabs = screen.getByRole('navigation', { name: 'Workloads' });
    const daemonSetsTab = within(tabs).getByRole('link', { name: /Daemon Sets/i });
    expect(daemonSetsTab).toHaveAccessibleName(/Daemon Sets.*unavailable/i);
    expect(daemonSetsTab.textContent).toContain('—');
    expect(daemonSetsTab.textContent).not.toMatch(/\b0\b/);

    const jobSetsTab = within(tabs).getByRole('link', { name: /^Job Sets$/i });
    expect(jobSetsTab.textContent).toBe('Job Sets');
    expect(jobSetsTab.textContent).not.toContain('—');
    expect(jobSetsTab.textContent).not.toMatch(/\b0\b/);
  });

  it('treats 403 on optional JobSets and LeaderWorkerSets like 404: no lock, no number, not in notice', () => {
    const dep = make(Deployment, 'Deployment', {
      name: 'web',
      uid: 'dep-web',
      spec: { replicas: 1 },
      status: { observedGeneration: 1, replicas: 1, updatedReplicas: 1, readyReplicas: 1 },
    });

    renderWithTabs(
      buildSources({
        Deployment: makeList({ 'prod-eu': { items: [dep] } }),
        DaemonSet: makeList({
          'prod-eu': { error: new ApiError('Forbidden', { status: 403, cluster: 'prod-eu' }) },
        }),
        JobSet: makeList({
          'prod-eu': { error: new ApiError('Forbidden', { status: 403, cluster: 'prod-eu' }) },
        }),
        LeaderWorkerSet: makeList({
          'prod-eu': { error: new ApiError('Forbidden', { status: 403, cluster: 'prod-eu' }) },
        }),
      })
    );

    const tabs = screen.getByRole('navigation', { name: 'Workloads' });
    const jobSetsTab = within(tabs).getByRole('link', { name: /^Job Sets$/i });
    expect(jobSetsTab.textContent).toBe('Job Sets');
    expect(jobSetsTab.textContent).not.toContain('—');

    const lwsTab = within(tabs).getByRole('link', { name: /^Leader Worker Sets$/i });
    expect(lwsTab.textContent).toBe('Leader Worker Sets');
    expect(lwsTab.textContent).not.toContain('—');

    const alert = screen.getByRole('alert');
    expect(alert).toHaveTextContent(/Daemon Sets/i);
    expect(alert).not.toHaveTextContent(/Job Sets/i);
    expect(alert).not.toHaveTextContent(/Leader Worker Sets/i);
  });

  it('renders rows of a ready cluster even when a second cluster never answers', () => {
    const depA = make(Deployment, 'Deployment', {
      name: 'ready-cluster-app',
      cluster: 'cluster-a',
      uid: 'dep-a',
      spec: { replicas: 1 },
      status: { observedGeneration: 1, replicas: 1, updatedReplicas: 1, readyReplicas: 1 },
    });

    const baseTwoCluster = (itemsA: Workload[] = []) =>
      makeList({
        'cluster-a': { items: itemsA },
        'cluster-b': { loading: true },
      });

    const sources = buildSources(
      {
        Pod: baseTwoCluster(),
        Deployment: baseTwoCluster([depA]),
        StatefulSet: baseTwoCluster(),
        DaemonSet: baseTwoCluster(),
        ReplicaSet: baseTwoCluster(),
        Job: baseTwoCluster(),
        CronJob: baseTwoCluster(),
        JobSet: baseTwoCluster(),
        LeaderWorkerSet: baseTwoCluster(),
      },
      ['cluster-a', 'cluster-b']
    );

    renderWithTabs(sources, { clusters: ['cluster-a', 'cluster-b'] });
    expect(screen.getByText('ready-cluster-app')).toBeInTheDocument();
  });

  it('shows the loader while loading, not "no data"', () => {
    const loading = makeList({ 'prod-eu': { loading: true } });
    const sources = buildSources({
      Pod: loading,
      Deployment: loading,
      StatefulSet: loading,
      DaemonSet: loading,
      ReplicaSet: loading,
      Job: loading,
      CronJob: loading,
      JobSet: loading,
      LeaderWorkerSet: loading,
    });

    renderWithTabs(sources);
    expect(screen.getByRole('progressbar')).toBeInTheDocument();
    expect(screen.queryByText(/No data to be shown/i)).not.toBeInTheDocument();
  });

  it('updates tabs, summary line, and rows to the same numbers when a namespace filter is active', () => {
    const depShop = make(Deployment, 'Deployment', {
      name: 'shop-api',
      namespace: 'shop',
      uid: 'dep-shop',
      spec: { replicas: 1 },
      status: { observedGeneration: 1, replicas: 1, updatedReplicas: 1, readyReplicas: 1 },
    });
    const depData = make(Deployment, 'Deployment', {
      name: 'data-worker',
      namespace: 'data',
      uid: 'dep-data',
      spec: { replicas: 1 },
      status: { observedGeneration: 1, replicas: 1, updatedReplicas: 1, readyReplicas: 0 },
    });
    const podData = make(Pod, 'Pod', {
      name: 'data-worker-0',
      namespace: 'data',
      uid: 'pod-data',
      ownerReferences: ownerRef('Deployment', 'dep-data'),
      status: {
        phase: 'Running',
        containerStatuses: [
          { name: 'app', ready: false, state: { waiting: { reason: 'CrashLoopBackOff' } } },
        ],
      },
    });

    const sources = buildSources({
      Deployment: makeList({ 'prod-eu': { items: [depShop, depData] } }),
      Pod: makeList({ 'prod-eu': { items: [podData] } }),
    });

    renderWithTabs(sources, { namespaces: ['shop'] });

    expect(screen.getByText('shop-api')).toBeInTheDocument();
    expect(screen.queryByText('data-worker')).not.toBeInTheDocument();
    expect(screen.getByText(/1 workload\b/i)).toBeInTheDocument();
    expect(screen.queryByText(/failing/i)).not.toBeInTheDocument();

    const tabs = screen.getByRole('navigation', { name: 'Workloads' });
    expect(within(tabs).getByRole('link', { name: /All, 1\b/i })).toBeInTheDocument();
    expect(within(tabs).getByRole('link', { name: /Deployments, 1\b/i })).toBeInTheDocument();
  });

  it('clears tab numbers when leaving the workloads page', () => {
    const dep = make(Deployment, 'Deployment', {
      name: 'web',
      uid: 'dep-web',
      spec: { replicas: 1 },
      status: { observedGeneration: 1, replicas: 1, updatedReplicas: 1, readyReplicas: 1 },
    });
    const sources = buildSources({
      Deployment: makeList({ 'prod-eu': { items: [dep] } }),
    });

    const { rerenderVisible } = renderWithTabs(sources);
    const tabs = screen.getByRole('navigation', { name: 'Workloads' });
    expect(within(tabs).getByRole('link', { name: /Deployments, 1\b/i })).toBeInTheDocument();

    rerenderVisible(false);
    expect(within(tabs).getByRole('link', { name: /^Deployments$/i })).toBeInTheDocument();
  });

  it('shows one consolidated notice with Pods-reason warning and expandable ClusterGroupErrorMessage', async () => {
    const dep = make(Deployment, 'Deployment', {
      name: 'web',
      uid: 'dep-web',
      spec: { replicas: 1 },
      status: { observedGeneration: 1, replicas: 1, updatedReplicas: 1, readyReplicas: 1 },
    });

    renderWithTabs(
      buildSources({
        Deployment: makeList({ 'prod-eu': { items: [dep] } }),
        Pod: makeList({
          'prod-eu': {
            error: new ApiError('pods is forbidden', { status: 403, cluster: 'prod-eu' }),
          },
        }),
        DaemonSet: makeList({
          'prod-eu': {
            error: new ApiError('daemonsets is forbidden', { status: 403, cluster: 'prod-eu' }),
          },
        }),
      })
    );

    const alerts = screen.getAllByRole('alert');
    expect(alerts).toHaveLength(1);
    expect(alerts[0]).toHaveTextContent(/Pods/i);
    expect(alerts[0]).toHaveTextContent(/Daemon Sets/i);
    expect(alerts[0]).toHaveTextContent(/403 Forbidden/i);
    expect(alerts[0]).toHaveTextContent(/Reasons can be missing because Pods could not be read/i);

    await userEvent.click(within(alerts[0]).getByRole('button', { name: /Show details/i }));
    expect(screen.getByRole('button', { name: /Hide details/i })).toBeInTheDocument();
    expect(screen.getAllByText(/You don't have permissions to view this resource/i)).toHaveLength(
      2
    );
  });

  it('finds rows when searching by a Kubernetes reason shown in the status column', async () => {
    const healthyDep = make(Deployment, 'Deployment', {
      name: 'healthy-web',
      uid: 'dep-ok',
      spec: { replicas: 1 },
      status: { observedGeneration: 1, replicas: 1, updatedReplicas: 1, readyReplicas: 1 },
    });
    const stuckDep = make(Deployment, 'Deployment', {
      name: 'rollout-api',
      uid: 'dep-img',
      spec: { replicas: 1 },
      status: { observedGeneration: 1, replicas: 2, updatedReplicas: 1, readyReplicas: 1 },
    });
    const stuckPod = make(Pod, 'Pod', {
      name: 'rollout-api-pod',
      uid: 'pod-img',
      ownerReferences: ownerRef('Deployment', 'dep-img'),
      status: {
        phase: 'Pending',
        containerStatuses: [
          { name: 'app', ready: false, state: { waiting: { reason: 'ErrImagePull' } } },
        ],
      },
    });

    renderWithTabs(
      buildSources({
        Deployment: makeList({ 'prod-eu': { items: [healthyDep, stuckDep] } }),
        Pod: makeList({ 'prod-eu': { items: [stuckPod] } }),
      })
    );

    const searchBtn = screen.getByRole('button', { name: /Show\/Hide search/i });
    await userEvent.click(searchBtn);
    const searchInput = screen.getByPlaceholderText(/Search/i);
    await userEvent.type(searchInput, 'ErrImagePull');

    await waitFor(() => {
      expect(screen.queryByText('healthy-web')).not.toBeInTheDocument();
    });
    expect(screen.getByText('rollout-api')).toBeInTheDocument();
  });

  it('Overview reads the exact same 9 workload lists in default and sections layouts', () => {
    const emptyList = makeList({ 'prod-eu': { items: [] } });
    const classes = [
      Pod,
      Deployment,
      StatefulSet,
      DaemonSet,
      ReplicaSet,
      Job,
      CronJob,
      JobSet,
      LeaderWorkerSet,
    ];
    const spies = classes.map(cls => vi.spyOn(cls, 'useList').mockReturnValue(emptyList as any));
    try {
      const renderOverview = (layout: 'sidebar' | 'sections') => {
        const store = configureStore({ reducer: reducers });
        if (layout === 'sections') {
          store.dispatch(
            themeSlice.actions.addCustomAppTheme({
              name: 'Magnesium Test',
              base: 'light',
              layout: 'sections',
            })
          );
          store.dispatch(setTheme('Magnesium Test'));
        }
        const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
        return render(
          <QueryClientProvider client={queryClient}>
            <TestContext store={store} routerMap={{ cluster: 'prod-eu' }} urlPrefix="/c">
              <ThemeProvider theme={createMuiTheme({ name: 'Test', layout })}>
                <Overview />
              </ThemeProvider>
            </TestContext>
          </QueryClientProvider>
        );
      };

      const defaultRun = renderOverview('sidebar');
      const beforeCount = spies.reduce((sum, s) => sum + s.mock.calls.length, 0);
      defaultRun.unmount();

      spies.forEach(s => s.mockClear());

      const sectionsRun = renderOverview('sections');
      const afterCount = spies.reduce((sum, s) => sum + s.mock.calls.length, 0);
      sectionsRun.unmount();

      expect(beforeCount).toBe(9);
      expect(afterCount).toBe(9);
    } finally {
      spies.forEach(s => s.mockRestore());
    }
  });

  describe('inspector integration', () => {
    const originalMatchMedia = window.matchMedia;

    function mockViewportWidth(docked: boolean) {
      window.matchMedia = vi.fn().mockImplementation((query: string) => ({
        matches: docked ? query.includes('min-width:1280px') : false,
        media: query,
        onchange: null,
        addListener: vi.fn(),
        removeListener: vi.fn(),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        dispatchEvent: vi.fn(),
      }));
    }

    beforeEach(() => {
      mockViewportWidth(true);
    });

    afterEach(() => {
      window.matchMedia = originalMatchMedia;
    });

    function makeThreeDeps() {
      const depA = make(Deployment, 'Deployment', {
        name: 'alpha-api',
        namespace: 'shop',
        uid: 'uid-alpha',
        spec: { replicas: 1 },
        status: { observedGeneration: 1, replicas: 1, updatedReplicas: 1, readyReplicas: 0 },
      });
      const depB = make(Deployment, 'Deployment', {
        name: 'beta-worker',
        namespace: 'data',
        uid: 'uid-beta',
        spec: { replicas: 2 },
        status: { observedGeneration: 1, replicas: 2, updatedReplicas: 2, readyReplicas: 2 },
      });
      const depC = make(Deployment, 'Deployment', {
        name: 'gamma-web',
        namespace: 'web',
        uid: 'uid-gamma',
        spec: { replicas: 1 },
        status: { observedGeneration: 1, replicas: 1, updatedReplicas: 1, readyReplicas: 1 },
      });
      return { depA, depB, depC };
    }

    it('opens on name and free row click; checkbox, row menu and namespace link do not open it', async () => {
      const { depA, depB } = makeThreeDeps();
      const sources = buildSources({
        Deployment: makeList({ 'prod-eu': { items: [depA, depB] } }),
      });

      renderWithTabs(sources);

      expect(screen.queryByRole('region', { name: 'alpha-api' })).not.toBeInTheDocument();

      // Namespace link does not open inspector
      const nsLink = screen.getByRole('link', { name: 'shop' });
      fireEvent.click(nsLink);
      expect(screen.queryByRole('region', { name: 'alpha-api' })).not.toBeInTheDocument();

      // Row checkbox (if present) or any button inside the row does not open inspector
      const rows = screen.getAllByRole('row').slice(1);
      const rowCheckbox = within(rows[0]).queryByRole('checkbox');
      if (rowCheckbox) {
        fireEvent.click(rowCheckbox);
        expect(screen.queryByRole('region', { name: 'alpha-api' })).not.toBeInTheDocument();
      }
      const rowButtons = within(rows[0]).queryAllByRole('button');
      for (const btn of rowButtons) {
        fireEvent.click(btn);
        expect(screen.queryByRole('region', { name: 'alpha-api' })).not.toBeInTheDocument();
        // Close any opened row menu before continuing
        const openMenu = document.querySelector('[role="menu"]');
        if (openMenu) {
          fireEvent.keyDown(openMenu, { key: 'Escape' });
        }
      }

      // Plain click on name opens inspector and sets aria-current="true"
      const alphaLink = screen.getByRole('link', { name: 'alpha-api' });
      fireEvent.click(alphaLink);
      expect(screen.getByRole('region', { name: 'alpha-api' })).toBeInTheDocument();
      expect(alphaLink).toHaveAttribute('aria-current', 'true');

      // Plain click on free part of another row switches inspector to that item and focuses its name link
      const betaLink = screen.getByRole('link', { name: 'beta-worker' });
      const betaRow = betaLink.closest('tr')!;
      const betaKindCell = within(betaRow).getByText('Deployment');
      fireEvent.click(betaKindCell);
      expect(screen.getByRole('region', { name: 'beta-worker' })).toBeInTheDocument();
      expect(screen.queryByRole('region', { name: 'alpha-api' })).not.toBeInTheDocument();
      expect(document.activeElement).toBe(betaLink);
    });

    it('Cmd+click on a name opens neither inspector nor Activity panel and does not cancel default action', () => {
      const { depA } = makeThreeDeps();
      const sources = buildSources({
        Deployment: makeList({ 'prod-eu': { items: [depA] } }),
      });
      const launchSpy = vi.spyOn(Activity, 'launch').mockImplementation(() => {});

      try {
        const { store } = renderWithTabs(sources);
        store.dispatch(setDetailDrawerEnabled(true));

        const alphaLink = screen.getByRole('link', { name: 'alpha-api' });
        const clickEvent = new MouseEvent('click', {
          bubbles: true,
          cancelable: true,
          metaKey: true,
        });
        const notCancelled = alphaLink.dispatchEvent(clickEvent);

        expect(notCancelled).toBe(true);
        expect(clickEvent.defaultPrevented).toBe(false);
        expect(launchSpy).not.toHaveBeenCalled();
        expect(screen.queryByRole('region', { name: 'alpha-api' })).not.toBeInTheDocument();
      } finally {
        launchSpy.mockRestore();
      }
    });

    it('supports full keyboard path: Enter, Down, Down, Up, shortcut i/F6 in and back, Escape', async () => {
      const { depA, depB, depC } = makeThreeDeps();
      const sources = buildSources({
        Deployment: makeList({ 'prod-eu': { items: [depA, depB, depC] } }),
      });

      renderWithTabs(sources);

      const linkA = screen.getByRole('link', { name: 'alpha-api' });
      const linkB = screen.getByRole('link', { name: 'beta-worker' });
      const linkC = screen.getByRole('link', { name: 'gamma-web' });

      // Focus row 0 and press Enter -> opens inspector, focus stays on name
      linkA.focus();
      expect(document.activeElement).toBe(linkA);
      fireEvent.keyDown(linkA, { key: 'Enter' });
      expect(screen.getByRole('region', { name: 'alpha-api' })).toBeInTheDocument();
      expect(document.activeElement).toBe(linkA);

      // Down -> moves focus & selection to row 1
      fireEvent.keyDown(linkA, { key: 'ArrowDown' });
      expect(screen.getByRole('region', { name: 'beta-worker' })).toBeInTheDocument();
      expect(document.activeElement).toBe(linkB);

      // Down -> moves focus & selection to row 2
      fireEvent.keyDown(linkB, { key: 'ArrowDown' });
      expect(screen.getByRole('region', { name: 'gamma-web' })).toBeInTheDocument();
      expect(document.activeElement).toBe(linkC);

      // Up -> moves focus & selection back to row 1
      fireEvent.keyDown(linkC, { key: 'ArrowUp' });
      expect(screen.getByRole('region', { name: 'beta-worker' })).toBeInTheDocument();
      expect(document.activeElement).toBe(linkB);

      // Shortcut 'i' -> moves focus into inspector
      const region = screen.getByRole('region', { name: 'beta-worker' });
      fireEvent.keyDown(document.activeElement!, { key: 'i' });
      expect(region.contains(document.activeElement)).toBe(true);

      // Shortcut 'i' again -> moves focus back to row 1's name link
      fireEvent.keyDown(document.activeElement!, { key: 'i' });
      expect(document.activeElement).toBe(linkB);

      // Shortcut 'F6' -> moves focus into inspector, and back
      fireEvent.keyDown(document.activeElement!, { key: 'F6' });
      expect(region.contains(document.activeElement)).toBe(true);
      fireEvent.keyDown(document.activeElement!, { key: 'F6' });
      expect(document.activeElement).toBe(linkB);

      // Escape -> closes inspector and returns focus to row 1's name link
      fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
      expect(screen.queryByRole('region', { name: 'beta-worker' })).not.toBeInTheDocument();
      expect(document.activeElement).toBe(linkB);
    });

    it('Escape inside an open menu does not close the inspector', () => {
      const { depA } = makeThreeDeps();
      const sources = buildSources({
        Deployment: makeList({ 'prod-eu': { items: [depA] } }),
      });

      renderWithTabs(sources);
      fireEvent.click(screen.getByRole('link', { name: 'alpha-api' }));
      expect(screen.getByRole('region', { name: 'alpha-api' })).toBeInTheDocument();

      // Simulate an open menu layer above the inspector
      const menu = document.createElement('div');
      menu.setAttribute('role', 'menu');
      const menuItem = document.createElement('button');
      menuItem.setAttribute('role', 'menuitem');
      menuItem.textContent = 'Delete';
      menu.appendChild(menuItem);
      document.body.appendChild(menu);

      try {
        menuItem.focus();
        fireEvent.keyDown(menuItem, { key: 'Escape' });
        expect(screen.getByRole('region', { name: 'alpha-api' })).toBeInTheDocument();
      } finally {
        menu.remove();
      }
    });

    it('Escape does not close the inspector while a full-size Activity panel is open above it', () => {
      const { depA } = makeThreeDeps();
      const sources = buildSources({
        Deployment: makeList({ 'prod-eu': { items: [depA] } }),
      });

      const { store } = renderWithTabs(sources);
      fireEvent.click(screen.getByRole('link', { name: 'alpha-api' }));
      expect(screen.getByRole('region', { name: 'alpha-api' })).toBeInTheDocument();

      // Open a full-size Activity (e.g. Expand Logs)
      act(() => {
        store.dispatch(
          activitySlice.actions.launchActivity({
            id: 'logs-uid-alpha',
            location: 'full',
            content: null,
          })
        );
      });

      fireEvent.keyDown(document.body, { key: 'Escape' });
      expect(screen.getByRole('region', { name: 'alpha-api' })).toBeInTheDocument();

      // Once the Activity closes, Escape closes the inspector again
      act(() => {
        store.dispatch(activitySlice.actions.close('logs-uid-alpha'));
      });
      fireEvent.keyDown(document.body, { key: 'Escape' });
      expect(screen.queryByRole('region', { name: 'alpha-api' })).not.toBeInTheDocument();
    });

    it('Escape with an open action dialog closes the dialog and leaves the inspector open', async () => {
      const { depA } = makeThreeDeps();
      depA.getAuthorization = vi.fn(async () => ({ status: { allowed: true, reason: '' } }));
      const sources = buildSources({
        Deployment: makeList({ 'prod-eu': { items: [depA] } }),
      });

      renderWithTabs(sources);
      fireEvent.click(screen.getByRole('link', { name: 'alpha-api' }));
      const region = screen.getByRole('region', { name: 'alpha-api' });
      const footer = within(region).getByTestId('workload-inspector-footer');
      const restartBtn = within(footer).getByRole('button', { name: 'Restart' });

      await waitFor(() => expect(restartBtn).toBeEnabled(), { timeout: 2000 });
      fireEvent.click(restartBtn);
      const dialog = await screen.findByRole('dialog');
      expect(dialog).toBeInTheDocument();

      fireEvent.keyDown(dialog, { key: 'Escape' });
      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
      expect(screen.getByRole('region', { name: 'alpha-api' })).toBeInTheDocument();
    });

    it('moves focus into the inspector heading under 1280 px when opening via Enter and returns it on Escape', () => {
      mockViewportWidth(false);

      const { depA } = makeThreeDeps();
      const sources = buildSources({
        Deployment: makeList({ 'prod-eu': { items: [depA] } }),
      });

      renderWithTabs(sources);
      const linkA = screen.getByRole('link', { name: 'alpha-api' });
      linkA.focus();
      fireEvent.keyDown(linkA, { key: 'Enter' });

      const region = screen.getByRole('region', { name: 'alpha-api' });
      expect(region).toBeInTheDocument();
      expect(region.contains(document.activeElement)).toBe(true);
      expect(document.activeElement?.tagName).toBe('H2');

      // Pressing i or F6 under 1280 px keeps focus in the inspector and never focuses the covered list
      fireEvent.keyDown(document.activeElement!, { key: 'i' });
      expect(region.contains(document.activeElement)).toBe(true);
      fireEvent.keyDown(document.activeElement!, { key: 'F6' });
      expect(region.contains(document.activeElement)).toBe(true);

      fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
      expect(screen.queryByRole('region', { name: 'alpha-api' })).not.toBeInTheDocument();
      expect(document.activeElement).toBe(linkA);
    });

    it('distinguishes deleted from cluster vs filtered out vs list no longer readable', () => {
      const { depA, depB } = makeThreeDeps();
      const initialSources = buildSources({
        Deployment: makeList({ 'prod-eu': { items: [depA, depB] } }),
      });

      const { store, rerenderSources } = renderWithTabs(initialSources);

      fireEvent.click(screen.getByRole('link', { name: 'alpha-api' }));
      const region = screen.getByRole('region', { name: 'alpha-api' });
      expect(region).toBeInTheDocument();
      expect(within(region).queryByText(/Deleted from cluster/i)).not.toBeInTheDocument();

      // 1. Filtered out by namespace -> NOT deleted
      store.dispatch(setNamespaceFilter(['data']));
      expect(screen.getByRole('region', { name: 'alpha-api' })).toBeInTheDocument();
      expect(
        within(screen.getByRole('region', { name: 'alpha-api' })).queryByText(
          /Deleted from cluster/i
        )
      ).not.toBeInTheDocument();

      // 2. List no longer readable (403) -> NOT deleted
      store.dispatch(setNamespaceFilter([]));
      rerenderSources(
        buildSources({
          Deployment: makeList({
            'prod-eu': { error: new ApiError('Forbidden', { status: 403, cluster: 'prod-eu' }) },
          }),
        })
      );
      expect(screen.getByRole('region', { name: 'alpha-api' })).toBeInTheDocument();
      expect(
        within(screen.getByRole('region', { name: 'alpha-api' })).queryByText(
          /Deleted from cluster/i
        )
      ).not.toBeInTheDocument();

      // 3. List succeeds without depA -> Deleted from cluster!
      rerenderSources(
        buildSources({
          Deployment: makeList({ 'prod-eu': { items: [depB] } }),
        })
      );
      const goneRegion = screen.getByRole('region', { name: 'alpha-api' });
      expect(within(goneRegion).getByText(/Deleted from cluster/i)).toBeInTheDocument();
      expect(within(goneRegion).getByRole('tab', { name: /YAML/i })).toHaveAttribute(
        'aria-selected',
        'true'
      );
    });

    it('keeps selection, current link, tab reset, and deletion separate across clusters sharing the same metadata.uid', () => {
      const euDep = make(Deployment, 'Deployment', {
        name: 'api',
        namespace: 'shop',
        cluster: 'prod-eu',
        uid: 'shared-uid',
        spec: { replicas: 1 },
        status: { observedGeneration: 1, replicas: 1, updatedReplicas: 1, readyReplicas: 0 },
      });
      const euPod = make(Pod, 'Pod', {
        name: 'api-eu-0',
        namespace: 'shop',
        cluster: 'prod-eu',
        uid: 'pod-eu-0',
        ownerReferences: ownerRef('Deployment', 'shared-uid'),
        status: {
          phase: 'Running',
          containerStatuses: [
            { name: 'app', ready: false, state: { waiting: { reason: 'CrashLoopBackOff' } } },
          ],
        },
      });
      const usDep = make(Deployment, 'Deployment', {
        name: 'api',
        namespace: 'shop',
        cluster: 'prod-us',
        uid: 'shared-uid',
        spec: { replicas: 2 },
        status: { observedGeneration: 1, replicas: 2, updatedReplicas: 2, readyReplicas: 2 },
      });

      const sources = buildSources(
        {
          Deployment: makeList({
            'prod-eu': { items: [euDep] },
            'prod-us': { items: [usDep] },
          }),
          Pod: makeList({
            'prod-eu': { items: [euPod] },
            'prod-us': { items: [] },
          }),
        },
        ['prod-eu', 'prod-us']
      );

      const { rerenderSources } = renderWithTabs(sources, { clusters: ['prod-eu', 'prod-us'] });

      const links = screen.getAllByRole('link', { name: 'api' });
      expect(links).toHaveLength(2);
      const [euLink, usLink] = links;

      // Enter on first link opens prod-eu (failing) with Logs tab and only one aria-current="true"
      euLink.focus();
      fireEvent.keyDown(euLink, { key: 'Enter' });

      const currentAfterEu = screen
        .getAllByRole('link', { name: 'api' })
        .filter(el => el.getAttribute('aria-current') === 'true');
      expect(currentAfterEu).toEqual([euLink]);

      const euInspector = screen.getByTestId('workload-inspector');
      expect(within(euInspector).getByText('prod-eu')).toBeInTheDocument();
      expect(within(euInspector).queryByText('prod-us')).not.toBeInTheDocument();
      expect(within(euInspector).getByRole('tab', { name: 'Logs' })).toHaveAttribute(
        'aria-selected',
        'true'
      );

      // Switch to YAML tab on prod-eu, then ArrowDown to prod-us (healthy) -> resets to Details tab
      fireEvent.click(within(euInspector).getByRole('tab', { name: 'YAML' }));
      expect(within(euInspector).getByRole('tab', { name: 'YAML' })).toHaveAttribute(
        'aria-selected',
        'true'
      );

      euLink.focus();
      fireEvent.keyDown(euLink, { key: 'ArrowDown' });

      const currentAfterUs = screen
        .getAllByRole('link', { name: 'api' })
        .filter(el => el.getAttribute('aria-current') === 'true');
      expect(currentAfterUs).toEqual([usLink]);

      const usInspector = screen.getByTestId('workload-inspector');
      expect(within(usInspector).getByText('prod-us')).toBeInTheDocument();
      expect(within(usInspector).queryByText('prod-eu')).not.toBeInTheDocument();
      expect(within(usInspector).getByRole('tab', { name: 'Details' })).toHaveAttribute(
        'aria-selected',
        'true'
      );

      // ArrowUp back to prod-eu -> resets to Logs tab
      fireEvent.keyDown(usLink, { key: 'ArrowUp' });
      const backEuInspector = screen.getByTestId('workload-inspector');
      expect(within(backEuInspector).getByText('prod-eu')).toBeInTheDocument();
      expect(within(backEuInspector).getByRole('tab', { name: 'Logs' })).toHaveAttribute(
        'aria-selected',
        'true'
      );

      // Deleting prod-eu's deployment marks prod-eu deleted even while prod-us still has shared-uid
      rerenderSources(
        buildSources(
          {
            Deployment: makeList({
              'prod-eu': { items: [] },
              'prod-us': { items: [usDep] },
            }),
            Pod: makeList({
              'prod-eu': { items: [] },
              'prod-us': { items: [] },
            }),
          },
          ['prod-eu', 'prod-us']
        )
      );
      const deletedInspector = screen.getByTestId('workload-inspector');
      expect(within(deletedInspector).getByText(/Deleted from cluster/i)).toBeInTheDocument();
      expect(within(deletedInspector).getByText('prod-eu')).toBeInTheDocument();
    });

    it('opens and switches between two clusters with distinct UIDs on All (control)', () => {
      const euDep = make(Deployment, 'Deployment', {
        name: 'api',
        namespace: 'shop',
        cluster: 'prod-eu',
        uid: 'uid-eu',
        spec: { replicas: 1 },
        status: { observedGeneration: 1, replicas: 1, updatedReplicas: 1, readyReplicas: 0 },
      });
      const usDep = make(Deployment, 'Deployment', {
        name: 'api',
        namespace: 'shop',
        cluster: 'prod-us',
        uid: 'uid-us',
        spec: { replicas: 2 },
        status: { observedGeneration: 1, replicas: 2, updatedReplicas: 2, readyReplicas: 2 },
      });

      const sources = buildSources(
        {
          Deployment: makeList({
            'prod-eu': { items: [euDep] },
            'prod-us': { items: [usDep] },
          }),
        },
        ['prod-eu', 'prod-us']
      );

      renderWithTabs(sources, { clusters: ['prod-eu', 'prod-us'] });

      const [euLink, usLink] = screen.getAllByRole('link', { name: 'api' });

      euLink.focus();
      fireEvent.keyDown(euLink, { key: 'Enter' });
      expect(
        screen
          .getAllByRole('link', { name: 'api' })
          .filter(el => el.getAttribute('aria-current') === 'true')
      ).toEqual([euLink]);
      expect(
        within(screen.getByTestId('workload-inspector')).getByText('prod-eu')
      ).toBeInTheDocument();

      fireEvent.keyDown(euLink, { key: 'ArrowDown' });
      expect(
        screen
          .getAllByRole('link', { name: 'api' })
          .filter(el => el.getAttribute('aria-current') === 'true')
      ).toEqual([usLink]);
      expect(
        within(screen.getByTestId('workload-inspector')).getByText('prod-us')
      ).toBeInTheDocument();
    });
  });
});
