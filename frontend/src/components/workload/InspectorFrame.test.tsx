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
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import React, { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../../lib/k8s/api/v2/ApiError';
import { clusterFetch } from '../../lib/k8s/api/v2/fetch';
import Deployment from '../../lib/k8s/deployment';
import { createMuiTheme } from '../../lib/themes';
import store from '../../redux/stores/store';
import { TestContext } from '../../test';
import { Activity } from '../activity/Activity';
import Link from '../common/Link';
import DeploymentsList from '../deployments/List';
import { WorkloadKindInspectorFrame } from './InspectorFrame';

vi.mock('../../lib/k8s/api/v2/fetch', async importOriginal => {
  const actual = await importOriginal<typeof import('../../lib/k8s/api/v2/fetch')>();
  return {
    ...actual,
    clusterFetch: vi.fn(),
  };
});

vi.mock('../common/Resource/LogsButton', async () => {
  const actual = await vi.importActual<typeof import('../common/Resource/LogsButton')>(
    '../common/Resource/LogsButton'
  );
  return {
    ...actual,
    WorkloadLogs: ({ item }: { item: Deployment }) => (
      <div data-testid="mock-workload-logs">Logs for {item.metadata.name}</div>
    ),
  };
});

vi.mock('../common/ObjectEventList', () => ({
  default: ({ object }: { object: Deployment }) => (
    <div data-testid="mock-events">Events for {object.metadata.name}</div>
  ),
}));

vi.mock('../resourceMap/details/KubeNodeDetails', () => ({
  KubeObjectDetails: ({ resource }: { resource: Deployment }) => (
    <div data-testid="mock-details">Details for {resource.metadata.name}</div>
  ),
}));

vi.mock('../common/Resource/EditorDialog', () => ({
  default: ({ item }: { item: any }) => (
    <div data-testid="mock-yaml">YAML for {item?.metadata?.name}</div>
  ),
}));

const OLD = '2026-01-01T02:00:00Z';

function makeDeployment(
  name: string,
  uid: string | undefined,
  readyReplicas = 2,
  replicas = 2,
  cluster = 'prod-eu'
) {
  const metadata: Record<string, any> = {
    name,
    namespace: 'shop',
    creationTimestamp: OLD,
    generation: 1,
  };
  if (uid !== undefined) {
    metadata.uid = uid;
  }
  const dep = new Deployment(
    {
      kind: 'Deployment',
      metadata,
      spec: { replicas, selector: { matchLabels: { app: name } } },
      status: { observedGeneration: 1, replicas, updatedReplicas: replicas, readyReplicas },
    } as any,
    cluster
  );
  dep.getAuthorization = vi.fn(async () => ({ status: { allowed: true, reason: '' } }));
  return dep;
}

function makeListResponse(items: Deployment[]) {
  const res: any = [items, null, vi.fn(), vi.fn()];
  res.items = items;
  res.errors = null;
  res.error = null;
  res.isLoading = false;
  res.isError = false;
  res.isFetching = false;
  res.isSuccess = true;
  res.status = 'success';
  res.clusterResults = { 'prod-eu': { data: items, error: null } };
  return res;
}

function makeGetResponse(item: Deployment | null, error: ApiError | null = null) {
  const res: any = [item, error, vi.fn(), vi.fn()];
  res.data = item;
  res.error = error;
  res.isLoading = false;
  res.isError = Boolean(error);
  res.isFetching = false;
  res.isSuccess = !error;
  res.status = error ? 'error' : 'success';
  return res;
}

function renderWithProviders(ui: React.ReactNode, clusterParam = 'prod-eu') {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const theme = createMuiTheme({ name: 'Magnesium Light', layout: 'sections' });
  return render(
    <QueryClientProvider client={queryClient}>
      <TestContext routerMap={{ cluster: clusterParam }} urlPrefix="/c">
        <ThemeProvider theme={theme}>{ui}</ThemeProvider>
      </TestContext>
    </QueryClientProvider>
  );
}

describe('WorkloadKindInspectorFrame', () => {
  beforeEach(() => {
    Activity.reset();
    vi.mocked(clusterFetch).mockReset();
    vi.mocked(clusterFetch).mockResolvedValue({
      ok: true,
      json: async () => ({
        apiVersion: 'v1',
        kind: 'PodList',
        metadata: { resourceVersion: '1' },
        items: [],
      }),
    } as any);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    Activity.reset();
  });

  it('on Deployments page in sections layout, clicking a name opens WorkloadInspector and does not open Headlamp panel', async () => {
    const api = makeDeployment('api', 'dep-api');
    vi.spyOn(Deployment, 'useList').mockReturnValue(makeListResponse([api]) as any);
    vi.spyOn(Deployment, 'useGet').mockReturnValue(makeGetResponse(api) as any);

    renderWithProviders(
      <WorkloadKindInspectorFrame>
        <DeploymentsList />
      </WorkloadKindInspectorFrame>
    );

    const nameLink = await screen.findByRole('link', { name: 'api' });
    fireEvent.click(nameLink);

    const inspector = await screen.findByTestId('workload-inspector');
    expect(within(inspector).getByRole('heading', { name: 'api' })).toBeInTheDocument();
    expect(Object.keys(store.getState().activity.activities)).toHaveLength(0);
  });

  it('marks the open item Deleted from cluster on 404, and not when it leaves the table through a filter', async () => {
    vi.useFakeTimers();
    const api = makeDeployment('api', 'dep-api');
    const worker = makeDeployment('worker', 'dep-worker');

    let currentGet = makeGetResponse(api);
    vi.spyOn(Deployment, 'useGet').mockImplementation(() => currentGet as any);

    function FilterableTable() {
      const [hideApi, setHideApi] = useState(false);
      const rows = hideApi ? [worker] : [api, worker];
      return (
        <div>
          <button type="button" onClick={() => setHideApi(true)}>
            Filter out api
          </button>
          <table>
            <tbody>
              {rows.map(row => (
                <tr key={row.metadata.uid}>
                  <td>
                    <Link kubeObject={row} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
    }

    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const theme = createMuiTheme({ name: 'Magnesium Light', layout: 'sections' });
    const renderTree = (tick: number) => (
      <QueryClientProvider client={queryClient}>
        <TestContext routerMap={{ cluster: 'prod-eu' }} urlPrefix="/c">
          <ThemeProvider theme={theme}>
            <WorkloadKindInspectorFrame>
              <FilterableTable key="stable" data-tick={tick} />
            </WorkloadKindInspectorFrame>
          </ThemeProvider>
        </TestContext>
      </QueryClientProvider>
    );

    const view = render(renderTree(0));

    fireEvent.click(screen.getByRole('link', { name: 'api' }));
    await act(async () => {
      vi.advanceTimersByTime(250);
      await Promise.resolve();
    });

    const inspector = screen.getByTestId('workload-inspector');
    expect(within(inspector).queryByText('Deleted from cluster')).not.toBeInTheDocument();

    // Filtering the row out of the table does NOT mark the open item deleted
    fireEvent.click(screen.getByRole('button', { name: 'Filter out api' }));
    expect(screen.queryByRole('link', { name: 'api' })).not.toBeInTheDocument();
    expect(within(inspector).queryByText('Deleted from cluster')).not.toBeInTheDocument();
    expect(within(inspector).getByTestId('workload-inspector-footer')).toBeInTheDocument();

    // A 404 from useGet marks the open item Deleted from cluster and hides the footer
    currentGet = makeGetResponse(null, new ApiError('Not Found', { status: 404 }));
    view.rerender(renderTree(1));
    await act(async () => {
      await Promise.resolve();
    });
    expect(
      within(screen.getByTestId('workload-inspector')).getByText('Deleted from cluster')
    ).toBeInTheDocument();
    expect(screen.queryByTestId('workload-inspector-footer')).not.toBeInTheDocument();
  });

  it('ten quick Down presses read the item and its pods once, for the last item', async () => {
    vi.useFakeTimers();
    const deps = Array.from({ length: 11 }, (_, i) =>
      makeDeployment(`svc-${String(i).padStart(2, '0')}`, `uid-${i}`)
    );
    const useGetSpy = vi.spyOn(Deployment, 'useGet').mockImplementation(name => {
      const found = deps.find(d => d.metadata.name === name) ?? deps[0];
      return makeGetResponse(found) as any;
    });

    renderWithProviders(
      <WorkloadKindInspectorFrame>
        <table>
          <tbody>
            {deps.map(dep => (
              <tr key={dep.metadata.uid}>
                <td>
                  <Link kubeObject={dep} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </WorkloadKindInspectorFrame>
    );

    // Click row 0, then press ArrowDown 10 times quickly (every 40 ms < 250 ms settle)
    const firstLink = screen.getByRole('link', { name: 'svc-00' });
    firstLink.focus();
    fireEvent.click(firstLink);

    for (let i = 0; i < 10; i++) {
      await act(async () => {
        vi.advanceTimersByTime(40);
      });
      const currentLink = screen.getByRole('link', { name: `svc-${String(i).padStart(2, '0')}` });
      fireEvent.keyDown(currentLink, { key: 'ArrowDown' });
    }

    // Nothing read before the 250 ms settle
    expect(useGetSpy).not.toHaveBeenCalled();
    expect(clusterFetch).not.toHaveBeenCalled();

    // After 250 ms, only the last item (svc-10) is read with useGet and its pods are fetched once
    await act(async () => {
      vi.advanceTimersByTime(250);
      await Promise.resolve();
    });

    const requestedNames = [...new Set(useGetSpy.mock.calls.map(([name]) => name))];
    expect(requestedNames).toEqual(['svc-10']);

    const podCalls = vi
      .mocked(clusterFetch)
      .mock.calls.map(([url]) => String(url))
      .filter(url => url.includes('/pods'));
    expect(podCalls).toHaveLength(1);
    expect(podCalls[0]).toContain('app%3Dsvc-10');
  });

  it('shows the pods-unreadable banner when the pod selector query fails and marks uid replacement deleted', async () => {
    const original = makeDeployment('api', 'uid-original');
    const recreated = makeDeployment('api', 'uid-new-generation');
    let currentGet = makeGetResponse(original);
    vi.spyOn(Deployment, 'useGet').mockImplementation(() => currentGet as any);
    vi.mocked(clusterFetch).mockRejectedValue(new Error('403 Forbidden'));

    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const theme = createMuiTheme({ name: 'Magnesium Light', layout: 'sections' });
    const renderTree = (tick: number) => (
      <QueryClientProvider client={queryClient}>
        <TestContext routerMap={{ cluster: 'prod-eu' }} urlPrefix="/c">
          <ThemeProvider theme={theme}>
            <WorkloadKindInspectorFrame>
              <table data-tick={tick}>
                <tbody>
                  <tr>
                    <td>
                      <Link kubeObject={original} />
                    </td>
                  </tr>
                </tbody>
              </table>
            </WorkloadKindInspectorFrame>
          </ThemeProvider>
        </TestContext>
      </QueryClientProvider>
    );

    const view = render(renderTree(0));
    fireEvent.click(screen.getByRole('link', { name: 'api' }));

    const inspector = screen.getByTestId('workload-inspector');
    expect(
      await within(inspector).findByText(
        /Pods could not be read, so pod reasons, node, and restarts may be missing/i,
        {},
        { timeout: 2000 }
      )
    ).toBeInTheDocument();

    // A different uid with the same name means the original object was deleted and replaced
    currentGet = makeGetResponse(recreated);
    view.rerender(renderTree(1));

    await waitFor(() => {
      expect(within(inspector).getByText('Deleted from cluster')).toBeInTheDocument();
    });
  });

  it('opens and switches between two clusters sharing the same metadata.uid without cross-cluster collision', async () => {
    vi.useFakeTimers();
    const euApi = makeDeployment('api', 'shared-uid', 2, 2, 'prod-eu');
    const usApi = makeDeployment('api', 'shared-uid', 0, 2, 'prod-us');

    const useGetSpy = vi.spyOn(Deployment, 'useGet').mockImplementation((_name, _ns, opts) => {
      const cluster = (opts as { cluster?: string } | undefined)?.cluster;
      return makeGetResponse(cluster === 'prod-us' ? usApi : euApi) as any;
    });
    vi.mocked(clusterFetch).mockImplementation(async (_url, opts) => {
      const cluster = (opts as { cluster?: string } | undefined)?.cluster;
      const nodeName = cluster === 'prod-us' ? 'node-us' : 'node-eu';
      return {
        ok: true,
        json: async () => ({
          apiVersion: 'v1',
          kind: 'PodList',
          metadata: { resourceVersion: '1' },
          items: [
            {
              kind: 'Pod',
              metadata: {
                name: `api-${cluster}-0`,
                namespace: 'shop',
                uid: `pod-${cluster}-0`,
                creationTimestamp: OLD,
              },
              spec: { nodeName },
              status: { phase: 'Running', containerStatuses: [] },
            },
          ],
        }),
      } as any;
    });

    renderWithProviders(
      <WorkloadKindInspectorFrame>
        <table>
          <tbody>
            <tr key="prod-eu">
              <td>
                <Link kubeObject={euApi} />
              </td>
              <td>prod-eu</td>
            </tr>
            <tr key="prod-us">
              <td>
                <Link kubeObject={usApi} />
              </td>
              <td>prod-us</td>
            </tr>
          </tbody>
        </table>
      </WorkloadKindInspectorFrame>,
      'prod-eu+prod-us'
    );

    const links = screen.getAllByRole('link', { name: 'api' });
    expect(links).toHaveLength(2);
    const [euLink, usLink] = links;

    // Focus the prod-eu link and press Enter
    euLink.focus();
    fireEvent.keyDown(euLink, { key: 'Enter' });

    const currentAfterEu = screen
      .getAllByRole('link', { name: 'api' })
      .filter(el => el.getAttribute('aria-current') === 'true');
    expect(currentAfterEu).toEqual([euLink]);

    // Nothing requested before 250 ms settle
    expect(useGetSpy).not.toHaveBeenCalled();
    expect(clusterFetch).not.toHaveBeenCalled();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(250);
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });

    expect(useGetSpy).toHaveBeenCalled();
    expect(
      useGetSpy.mock.calls.every(
        ([, , opts]) => (opts as { cluster?: string } | undefined)?.cluster === 'prod-eu'
      )
    ).toBe(true);
    const euPodCalls = vi
      .mocked(clusterFetch)
      .mock.calls.filter(([url]) => String(url).includes('/pods'));
    expect(euPodCalls).toHaveLength(1);
    expect((euPodCalls[0][1] as { cluster?: string } | undefined)?.cluster).toBe('prod-eu');

    // Change the inspector tab so we can verify cluster change resets selection-specific state
    const euInspector = screen.getByTestId('workload-inspector');
    expect(within(euInspector).getByText('node-eu')).toBeInTheDocument();
    expect(within(euInspector).getByRole('tab', { name: 'Details' })).toHaveAttribute(
      'aria-selected',
      'true'
    );
    fireEvent.click(within(euInspector).getByRole('tab', { name: 'YAML' }));
    expect(within(euInspector).getByRole('tab', { name: 'YAML' })).toHaveAttribute(
      'aria-selected',
      'true'
    );

    // Switch to prod-us via ArrowDown
    useGetSpy.mockClear();
    vi.mocked(clusterFetch).mockClear();
    euLink.focus();
    fireEvent.keyDown(euLink, { key: 'ArrowDown' });

    const currentAfterUs = screen
      .getAllByRole('link', { name: 'api' })
      .filter(el => el.getAttribute('aria-current') === 'true');
    expect(currentAfterUs).toEqual([usLink]);

    // Nested inspector resets selection-specific tab state (failed prod-us opens on Logs, not YAML)
    const usInspector = screen.getByTestId('workload-inspector');
    expect(within(usInspector).getByRole('tab', { name: 'Logs' })).toHaveAttribute(
      'aria-selected',
      'true'
    );

    // Nothing requested for prod-us before 250 ms settle
    expect(useGetSpy).not.toHaveBeenCalled();
    expect(clusterFetch).not.toHaveBeenCalled();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(250);
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });

    expect(useGetSpy).toHaveBeenCalled();
    expect(
      useGetSpy.mock.calls.every(
        ([, , opts]) => (opts as { cluster?: string } | undefined)?.cluster === 'prod-us'
      )
    ).toBe(true);
    const usPodCalls = vi
      .mocked(clusterFetch)
      .mock.calls.filter(([url]) => String(url).includes('/pods'));
    expect(usPodCalls).toHaveLength(1);
    expect((usPodCalls[0][1] as { cluster?: string } | undefined)?.cluster).toBe('prod-us');
    expect(
      within(screen.getByTestId('workload-inspector')).getByText('node-us')
    ).toBeInTheDocument();
    expect(
      within(screen.getByTestId('workload-inspector')).queryByText('node-eu')
    ).not.toBeInTheDocument();

    // Advance past pod query staleTime, then switch back to prod-eu via row click on the first row
    await act(async () => {
      vi.advanceTimersByTime(31_000);
    });
    useGetSpy.mockClear();
    vi.mocked(clusterFetch).mockClear();
    fireEvent.click(screen.getByText('prod-eu'));

    const currentBackToEu = screen
      .getAllByRole('link', { name: 'api' })
      .filter(el => el.getAttribute('aria-current') === 'true');
    expect(currentBackToEu).toEqual([euLink]);
    expect(
      within(screen.getByTestId('workload-inspector')).getByRole('tab', { name: 'Details' })
    ).toHaveAttribute('aria-selected', 'true');

    await act(async () => {
      await vi.advanceTimersByTimeAsync(250);
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });

    expect(useGetSpy).toHaveBeenCalled();
    expect(
      useGetSpy.mock.calls.every(
        ([, , opts]) => (opts as { cluster?: string } | undefined)?.cluster === 'prod-eu'
      )
    ).toBe(true);
    const backPodCalls = vi
      .mocked(clusterFetch)
      .mock.calls.filter(([url]) => String(url).includes('/pods'));
    expect(backPodCalls).toHaveLength(1);
    expect((backPodCalls[0][1] as { cluster?: string } | undefined)?.cluster).toBe('prod-eu');
    expect(
      within(screen.getByTestId('workload-inspector')).getByText('node-eu')
    ).toBeInTheDocument();
    expect(
      within(screen.getByTestId('workload-inspector')).queryByText('node-us')
    ).not.toBeInTheDocument();
  });

  it('opens and switches between two clusters with distinct UIDs (control)', async () => {
    vi.useFakeTimers();
    const euApi = makeDeployment('api', 'uid-eu', 2, 2, 'prod-eu');
    const usApi = makeDeployment('api', 'uid-us', 2, 2, 'prod-us');

    const useGetSpy = vi.spyOn(Deployment, 'useGet').mockImplementation((_name, _ns, opts) => {
      const cluster = (opts as { cluster?: string } | undefined)?.cluster;
      return makeGetResponse(cluster === 'prod-us' ? usApi : euApi) as any;
    });

    renderWithProviders(
      <WorkloadKindInspectorFrame>
        <table>
          <tbody>
            <tr key="prod-eu">
              <td>
                <Link kubeObject={euApi} />
              </td>
              <td>prod-eu</td>
            </tr>
            <tr key="prod-us">
              <td>
                <Link kubeObject={usApi} />
              </td>
              <td>prod-us</td>
            </tr>
          </tbody>
        </table>
      </WorkloadKindInspectorFrame>,
      'prod-eu+prod-us'
    );

    const [euLink, usLink] = screen.getAllByRole('link', { name: 'api' });

    euLink.focus();
    fireEvent.keyDown(euLink, { key: 'Enter' });
    expect(
      screen
        .getAllByRole('link', { name: 'api' })
        .filter(el => el.getAttribute('aria-current') === 'true')
    ).toEqual([euLink]);

    await act(async () => {
      vi.advanceTimersByTime(250);
      await Promise.resolve();
    });

    expect(useGetSpy).toHaveBeenCalledWith(
      'api',
      'shop',
      expect.objectContaining({ cluster: 'prod-eu' })
    );
    const euPodCalls = vi
      .mocked(clusterFetch)
      .mock.calls.filter(([url]) => String(url).includes('/pods'));
    expect(euPodCalls).toHaveLength(1);
    expect((euPodCalls[0][1] as { cluster?: string } | undefined)?.cluster).toBe('prod-eu');

    useGetSpy.mockClear();
    vi.mocked(clusterFetch).mockClear();
    fireEvent.keyDown(euLink, { key: 'ArrowDown' });
    expect(
      screen
        .getAllByRole('link', { name: 'api' })
        .filter(el => el.getAttribute('aria-current') === 'true')
    ).toEqual([usLink]);

    await act(async () => {
      vi.advanceTimersByTime(250);
      await Promise.resolve();
    });

    expect(useGetSpy).toHaveBeenCalledWith(
      'api',
      'shop',
      expect.objectContaining({ cluster: 'prod-us' })
    );
    const usPodCalls = vi
      .mocked(clusterFetch)
      .mock.calls.filter(([url]) => String(url).includes('/pods'));
    expect(usPodCalls).toHaveLength(1);
    expect((usPodCalls[0][1] as { cluster?: string } | undefined)?.cluster).toBe('prod-us');
  });

  it('retains the missing-UID fallback across clusters', async () => {
    vi.useFakeTimers();
    const euApi = makeDeployment('api', undefined, 2, 2, 'prod-eu');
    const usApi = makeDeployment('api', undefined, 2, 2, 'prod-us');

    const useGetSpy = vi.spyOn(Deployment, 'useGet').mockImplementation((_name, _ns, opts) => {
      const cluster = (opts as { cluster?: string } | undefined)?.cluster;
      return makeGetResponse(cluster === 'prod-us' ? usApi : euApi) as any;
    });

    renderWithProviders(
      <WorkloadKindInspectorFrame>
        <table>
          <tbody>
            <tr key="prod-eu">
              <td>
                <Link kubeObject={euApi} />
              </td>
              <td>prod-eu</td>
            </tr>
            <tr key="prod-us">
              <td>
                <Link kubeObject={usApi} />
              </td>
              <td>prod-us</td>
            </tr>
          </tbody>
        </table>
      </WorkloadKindInspectorFrame>,
      'prod-eu+prod-us'
    );

    const [euLink, usLink] = screen.getAllByRole('link', { name: 'api' });

    euLink.focus();
    fireEvent.keyDown(euLink, { key: 'Enter' });
    expect(
      screen
        .getAllByRole('link', { name: 'api' })
        .filter(el => el.getAttribute('aria-current') === 'true')
    ).toEqual([euLink]);

    await act(async () => {
      vi.advanceTimersByTime(250);
      await Promise.resolve();
    });

    expect(useGetSpy).toHaveBeenCalledWith(
      'api',
      'shop',
      expect.objectContaining({ cluster: 'prod-eu' })
    );

    useGetSpy.mockClear();
    fireEvent.keyDown(euLink, { key: 'ArrowDown' });
    expect(
      screen
        .getAllByRole('link', { name: 'api' })
        .filter(el => el.getAttribute('aria-current') === 'true')
    ).toEqual([usLink]);

    await act(async () => {
      vi.advanceTimersByTime(250);
      await Promise.resolve();
    });

    expect(useGetSpy).toHaveBeenCalledWith(
      'api',
      'shop',
      expect.objectContaining({ cluster: 'prod-us' })
    );
  });

  it('closes on Escape at 480 px and restores focus when only a hidden mounted menu is in the DOM', async () => {
    const originalMatchMedia = window.matchMedia;
    window.matchMedia = vi.fn().mockImplementation((query: string) => ({
      matches: query.includes('max-width:599.95px'),
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    }));

    const api = makeDeployment('api', 'dep-api');
    vi.spyOn(Deployment, 'useGet').mockReturnValue(makeGetResponse(api) as any);

    const hiddenMenu = document.createElement('ul');
    hiddenMenu.setAttribute('role', 'menu');
    hiddenMenu.style.visibility = 'hidden';
    document.body.appendChild(hiddenMenu);

    const hiddenWrapper = document.createElement('div');
    hiddenWrapper.style.display = 'none';
    const displayNoneDialog = document.createElement('div');
    displayNoneDialog.setAttribute('role', 'dialog');
    hiddenWrapper.appendChild(displayNoneDialog);
    document.body.appendChild(hiddenWrapper);

    try {
      renderWithProviders(
        <WorkloadKindInspectorFrame>
          <table>
            <tbody>
              <tr>
                <td>
                  <Link kubeObject={api} />
                </td>
              </tr>
            </tbody>
          </table>
        </WorkloadKindInspectorFrame>
      );

      const nameLink = screen.getByRole('link', { name: 'api' });
      fireEvent.click(nameLink);

      const inspector = screen.getByTestId('workload-inspector');
      const heading = within(inspector).getByRole('heading', { name: 'api' });
      expect(document.activeElement).toBe(heading);

      fireEvent.keyDown(heading, { key: 'Escape' });

      expect(screen.queryByTestId('workload-inspector')).not.toBeInTheDocument();
      expect(document.activeElement).toBe(nameLink);
    } finally {
      hiddenMenu.remove();
      hiddenWrapper.remove();
      window.matchMedia = originalMatchMedia;
    }
  });

  it('keeps the inspector open on Escape for a visible menu, visible dialog, editable field, or active Activity', async () => {
    const originalMatchMedia = window.matchMedia;
    window.matchMedia = vi.fn().mockImplementation((query: string) => ({
      matches: query.includes('max-width:599.95px'),
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    }));

    const api = makeDeployment('api', 'dep-api');
    vi.spyOn(Deployment, 'useGet').mockReturnValue(makeGetResponse(api) as any);

    const hiddenMenu = document.createElement('ul');
    hiddenMenu.setAttribute('role', 'menu');
    hiddenMenu.style.visibility = 'hidden';
    document.body.appendChild(hiddenMenu);

    const visibleMenu = document.createElement('div');
    visibleMenu.setAttribute('role', 'menu');
    const menuItem = document.createElement('button');
    menuItem.setAttribute('role', 'menuitem');
    menuItem.textContent = 'Edit YAML';
    visibleMenu.appendChild(menuItem);
    document.body.appendChild(visibleMenu);

    const visibleDialog = document.createElement('div');
    visibleDialog.setAttribute('role', 'dialog');

    const input = document.createElement('input');
    document.body.appendChild(input);

    try {
      renderWithProviders(
        <WorkloadKindInspectorFrame>
          <table>
            <tbody>
              <tr>
                <td>
                  <Link kubeObject={api} />
                </td>
              </tr>
            </tbody>
          </table>
        </WorkloadKindInspectorFrame>
      );

      const nameLink = screen.getByRole('link', { name: 'api' });
      fireEvent.click(nameLink);
      const heading = within(screen.getByTestId('workload-inspector')).getByRole('heading', {
        name: 'api',
      });
      expect(document.activeElement).toBe(heading);

      // Visible menu keeps inspector open even when a hidden menu precedes it in the DOM
      fireEvent.keyDown(heading, { key: 'Escape' });
      expect(screen.getByTestId('workload-inspector')).toBeInTheDocument();

      visibleMenu.remove();

      // Visible dialog keeps inspector open
      document.body.appendChild(visibleDialog);
      fireEvent.keyDown(heading, { key: 'Escape' });
      expect(screen.getByTestId('workload-inspector')).toBeInTheDocument();

      visibleDialog.remove();

      // Editable input keeps inspector open
      input.focus();
      fireEvent.keyDown(input, { key: 'Escape' });
      expect(screen.getByTestId('workload-inspector')).toBeInTheDocument();

      // Active Activity keeps inspector open
      act(() => {
        Activity.launch({
          id: 'logs-dep-api',
          title: 'Logs',
          location: 'full',
          content: <div />,
        });
      });
      heading.focus();
      fireEvent.keyDown(heading, { key: 'Escape' });
      expect(screen.getByTestId('workload-inspector')).toBeInTheDocument();

      // Once the Activity closes (only the hidden menu remains), Escape closes and restores focus
      act(() => {
        Activity.close('logs-dep-api');
      });
      fireEvent.keyDown(heading, { key: 'Escape' });
      expect(screen.queryByTestId('workload-inspector')).not.toBeInTheDocument();
      expect(document.activeElement).toBe(nameLink);
    } finally {
      hiddenMenu.remove();
      visibleMenu.remove();
      visibleDialog.remove();
      input.remove();
      window.matchMedia = originalMatchMedia;
    }
  });
});
