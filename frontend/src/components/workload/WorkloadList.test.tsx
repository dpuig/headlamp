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
import { render, screen, waitFor, within } from '@testing-library/react';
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
import { setNamespaceFilter } from '../../redux/filterSlice';
import reducers from '../../redux/reducers/reducers';
import { TestContext } from '../../test';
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
  const tree = (visible: boolean) => (
    <QueryClientProvider client={queryClient}>
      <TestContext store={store} routerMap={{ cluster: clusterParam }} urlPrefix="/c">
        <ThemeProvider theme={createMuiTheme({ name: 'Test', layout: 'sections' })}>
          <TabStatusProvider>
            <SectionTabs />
            {visible ? <WorkloadList sources={sources} /> : <div data-testid="other-page" />}
          </TabStatusProvider>
        </ThemeProvider>
      </TestContext>
    </QueryClientProvider>
  );

  const rendered = render(tree(showPage));
  return {
    ...rendered,
    store,
    rerenderVisible: (visible: boolean) => rendered.rerender(tree(visible)),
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
});
