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
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../../lib/k8s/api/v2/ApiError';
import { clusterFetch } from '../../lib/k8s/api/v2/fetch';
import { useWebSocket } from '../../lib/k8s/api/v2/multiplexer';
import { useWebSockets } from '../../lib/k8s/api/v2/webSocket';
import Deployment from '../../lib/k8s/deployment';
import StatefulSet from '../../lib/k8s/statefulSet';
import { createMuiTheme } from '../../lib/themes';
import { TestContext } from '../../test';
import { Activity } from '../activity/Activity';
import Link from '../common/Link';
import { KubeObjectDetails } from '../resourceMap/details/KubeNodeDetails';
import { WorkloadKindInspectorFrame } from './InspectorFrame';

vi.mock('../../lib/k8s/api/v2/fetch', async importOriginal => {
  const actual = await importOriginal<typeof import('../../lib/k8s/api/v2/fetch')>();
  return {
    ...actual,
    clusterFetch: vi.fn(),
  };
});

vi.mock('../../lib/k8s/api/v2/multiplexer', async importOriginal => {
  const actual = await importOriginal<typeof import('../../lib/k8s/api/v2/multiplexer')>();
  return {
    ...actual,
    useWebSocket: vi.fn(),
  };
});

vi.mock('../../lib/k8s/api/v2/webSocket', async importOriginal => {
  const actual = await importOriginal<typeof import('../../lib/k8s/api/v2/webSocket')>();
  return {
    ...actual,
    useWebSockets: vi.fn(),
  };
});

const OLD = '2026-01-01T02:00:00Z';

function makeDeploymentJson(
  name: string,
  uid: string,
  rv = '100',
  readyReplicas = 2,
  replicas = 2
) {
  return {
    apiVersion: 'apps/v1',
    kind: 'Deployment',
    metadata: {
      name,
      namespace: 'shop',
      uid,
      resourceVersion: rv,
      creationTimestamp: OLD,
      generation: 1,
    },
    spec: {
      replicas,
      selector: { matchLabels: { app: name } },
      template: { spec: { containers: [{ name: 'app', image: 'nginx:1.25' }] } },
    },
    status: { observedGeneration: 1, replicas, updatedReplicas: replicas, readyReplicas },
  };
}

function makeStatefulSetJson(
  name: string,
  uid: string,
  rv = '100',
  readyReplicas = 2,
  replicas = 2
) {
  return {
    apiVersion: 'apps/v1',
    kind: 'StatefulSet',
    metadata: {
      name,
      namespace: 'shop',
      uid,
      resourceVersion: rv,
      creationTimestamp: OLD,
      generation: 1,
    },
    spec: {
      serviceName: name,
      replicas,
      selector: { matchLabels: { app: name } },
      template: { spec: { containers: [{ name: 'app', image: 'postgres:16' }] } },
    },
    status: { observedGeneration: 1, replicas, updatedReplicas: replicas, readyReplicas },
  };
}

function makeDeployment(name: string, uid: string, rv = '100', readyReplicas = 2, replicas = 2) {
  return new Deployment(
    makeDeploymentJson(name, uid, rv, readyReplicas, replicas) as any,
    'prod-eu'
  );
}

function makeStatefulSet(name: string, uid: string, rv = '100', readyReplicas = 2, replicas = 2) {
  return new StatefulSet(
    makeStatefulSetJson(name, uid, rv, readyReplicas, replicas) as any,
    'prod-eu'
  );
}

function jsonResponse(body: unknown, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
    text: async () => JSON.stringify(body),
  } as Response;
}

interface RecordedRequest {
  url: string;
  method: string;
  cluster?: string;
}

interface RecordedWatch {
  url: string;
  onMessage: (msg: any) => void;
  onReady?: () => void;
}

function classifyRequests(requests: RecordedRequest[]) {
  const deploymentGets = requests.filter(
    r =>
      r.method === 'GET' &&
      /^\/?apis\/apps\/v1\/namespaces\/[^/]+\/deployments\/[^/?]+$/.test(r.url)
  );
  const deploymentRecoveryLists = requests.filter(
    r =>
      r.method === 'GET' &&
      /^\/?apis\/apps\/v1\/namespaces\/[^/]+\/deployments\?/.test(r.url) &&
      r.url.includes('fieldSelector=metadata.name')
  );
  const statefulSetGets = requests.filter(
    r =>
      r.method === 'GET' &&
      /^\/?apis\/apps\/v1\/namespaces\/[^/]+\/statefulsets\/[^/?]+$/.test(r.url)
  );
  const corePodLists = requests.filter(
    r => r.method === 'GET' && /^\/?api\/v1\/namespaces\/[^/]+\/pods(\?|$)/.test(r.url)
  );
  const podMetrics = requests.filter(r => r.url.includes('apis/metrics.k8s.io/'));
  return {
    deploymentGets,
    deploymentRecoveryLists,
    statefulSetGets,
    corePodLists,
    podMetrics,
  };
}

function createProdQueryClient() {
  return new QueryClient({
    defaultOptions: {
      queries: {
        staleTime: 3 * 60_000,
        refetchOnWindowFocus: false,
        retry: false,
      },
    },
  });
}

describe('WorkloadKindInspectorFrame real request counts', () => {
  let requests: RecordedRequest[];
  let readyCallbacks: Array<() => void>;
  let firedReadyKeys: Set<string>;
  let depMap: Map<string, ReturnType<typeof makeDeploymentJson>>;
  let stsMap: Map<string, ReturnType<typeof makeStatefulSetJson>>;
  let podListError: ApiError | null;
  let watchConnections: RecordedWatch[];

  beforeEach(() => {
    Activity.reset();
    requests = [];
    readyCallbacks = [];
    firedReadyKeys = new Set();
    depMap = new Map();
    stsMap = new Map();
    podListError = null;
    watchConnections = [];

    vi.mocked(clusterFetch).mockImplementation(async (urlInput, opts) => {
      const url = String(urlInput);
      const method = (opts?.method ?? 'GET').toUpperCase();
      const cluster = opts?.cluster;
      requests.push({ url, method, cluster });

      if (url.includes('selfsubjectaccessreviews')) {
        return jsonResponse({ status: { allowed: true } });
      }
      const depMatch = url.match(/^\/?apis\/apps\/v1\/namespaces\/([^/]+)\/deployments\/([^/?]+)$/);
      if (depMatch) {
        const found = depMap.get(depMatch[2]);
        if (!found) {
          throw new ApiError('Not Found', { status: 404, cluster });
        }
        return jsonResponse(found);
      }
      if (
        /^\/?apis\/apps\/v1\/namespaces\/[^/]+\/deployments\?/.test(url) &&
        url.includes('fieldSelector=metadata.name')
      ) {
        const nameMatch = url.match(/fieldSelector=metadata\.name%3D([^&]+)/);
        const found = nameMatch ? depMap.get(nameMatch[1]) : undefined;
        return jsonResponse({
          apiVersion: 'apps/v1',
          kind: 'DeploymentList',
          metadata: { resourceVersion: '150' },
          items: found ? [found] : [],
        });
      }
      const stsMatch = url.match(
        /^\/?apis\/apps\/v1\/namespaces\/([^/]+)\/statefulsets\/([^/?]+)$/
      );
      if (stsMatch) {
        const found = stsMap.get(stsMatch[2]);
        if (!found) {
          throw new ApiError('Not Found', { status: 404, cluster });
        }
        return jsonResponse(found);
      }
      if (/^\/?api\/v1\/namespaces\/[^/]+\/pods(\?|$)/.test(url)) {
        if (podListError) {
          throw podListError;
        }
        const selMatch = url.match(/labelSelector=app%3D([^&]+)/);
        const app = selMatch?.[1] ?? 'unknown';
        return jsonResponse({
          apiVersion: 'v1',
          kind: 'PodList',
          metadata: { resourceVersion: '200' },
          items: [
            {
              apiVersion: 'v1',
              kind: 'Pod',
              metadata: {
                name: `${app}-0`,
                namespace: 'shop',
                uid: `pod-${app}-0`,
                creationTimestamp: OLD,
              },
              spec: { nodeName: `node-${app}`, containers: [{ name: 'app', image: 'nginx:1.25' }] },
              status: { phase: 'Running', containerStatuses: [] },
            },
          ],
        });
      }
      if (url.includes('apis/metrics.k8s.io/')) {
        return jsonResponse({
          kind: 'PodMetricsList',
          apiVersion: 'metrics.k8s.io/v1beta1',
          items: [],
        });
      }
      if (url.includes('/events')) {
        return jsonResponse({
          kind: 'EventList',
          apiVersion: 'v1',
          metadata: { resourceVersion: '1' },
          items: [],
        });
      }
      if (url.includes('/replicasets')) {
        return jsonResponse({
          kind: 'ReplicaSetList',
          apiVersion: 'apps/v1',
          metadata: { resourceVersion: '1' },
          items: [],
        });
      }
      return jsonResponse({ items: [], metadata: { resourceVersion: '1' } });
    });

    vi.mocked(useWebSocket).mockImplementation((opts: any) => {
      if (!opts?.enabled) return;
      const url = typeof opts.url === 'function' ? opts.url() : '';
      const key = `mux:${opts.cluster}:${url}:${opts.generation ?? 0}`;
      watchConnections.push({ url, onMessage: opts.onMessage, onReady: opts.onReady });
      if (opts.onReady && !firedReadyKeys.has(key)) {
        firedReadyKeys.add(key);
        readyCallbacks.push(opts.onReady);
      }
    });

    vi.mocked(useWebSockets).mockImplementation((opts: any) => {
      if (!opts?.enabled) return;
      for (const conn of opts.connections ?? []) {
        const key = `legacy:${conn.cluster}:${conn.url}:${conn.generation ?? 0}`;
        watchConnections.push({ url: conn.url, onMessage: conn.onMessage, onReady: conn.onReady });
        if (conn.onReady && !firedReadyKeys.has(key)) {
          firedReadyKeys.add(key);
          readyCallbacks.push(conn.onReady);
        }
      }
    });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    Activity.reset();
  });

  async function flushWatchReady() {
    while (readyCallbacks.length > 0) {
      const cbs = readyCallbacks.splice(0);
      await act(async () => {
        for (const cb of cbs) cb();
        await Promise.resolve();
        await Promise.resolve();
      });
    }
  }

  function renderFrame(ui: React.ReactNode, client = createProdQueryClient()) {
    return render(
      <QueryClientProvider client={client}>
        <TestContext routerMap={{ cluster: 'prod-eu' }} urlPrefix="/c">
          <ThemeProvider theme={createMuiTheme({ name: 'Magnesium Light', layout: 'sections' })}>
            {ui}
          </ThemeProvider>
        </TestContext>
      </QueryClientProvider>
    );
  }

  it('standalone Details control: makes initial + watch-reconcile object GETs and one core pod LIST', async () => {
    const dep = makeDeployment('svc-10', 'uid-10');
    depMap.set('svc-10', dep.jsonData as any);

    const view = renderFrame(<KubeObjectDetails resource={dep} />);

    await act(async () => {
      await new Promise(resolve => setTimeout(resolve, 100));
    });
    await flushWatchReady();
    await act(async () => {
      await new Promise(resolve => setTimeout(resolve, 50));
    });
    await flushWatchReady();

    const counts = classifyRequests(requests);
    expect(counts.deploymentGets).toHaveLength(2);
    expect(counts.corePodLists).toHaveLength(1);
    expect(counts.podMetrics).toHaveLength(1);
    view.unmount();
  });

  it('after Enter + ten fast ArrowDown presses on Details tab, reads only the last Deployment and its pods once each', async () => {
    vi.useFakeTimers();
    const deps = Array.from({ length: 12 }, (_, i) => {
      const name = `svc-${String(i).padStart(2, '0')}`;
      const dep = makeDeployment(name, `uid-${i}`);
      depMap.set(name, dep.jsonData as any);
      return dep;
    });

    const view = renderFrame(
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

    const firstLink = screen.getByRole('link', { name: 'svc-00' });
    firstLink.focus();
    fireEvent.keyDown(firstLink, { key: 'Enter' });

    for (let i = 0; i < 10; i++) {
      await act(async () => {
        await vi.advanceTimersByTimeAsync(32);
      });
      const currentLink = screen.getByRole('link', { name: `svc-${String(i).padStart(2, '0')}` });
      fireEvent.keyDown(currentLink, { key: 'ArrowDown' });
    }

    // Nothing requested before 250 ms settle
    const beforeSettle = classifyRequests(requests);
    expect(beforeSettle.deploymentGets).toHaveLength(0);
    expect(beforeSettle.corePodLists).toHaveLength(0);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(260);
    });
    await flushWatchReady();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(50);
    });
    await flushWatchReady();

    const counts = classifyRequests(requests);
    expect(counts.deploymentGets.map(r => r.url)).toEqual([
      'apis/apps/v1/namespaces/shop/deployments/svc-10',
    ]);
    expect(counts.corePodLists.map(r => r.url)).toEqual([
      'api/v1/namespaces/shop/pods?labelSelector=app%3Dsvc-10',
    ]);
    expect(counts.podMetrics).toHaveLength(1);
    expect(
      within(screen.getByTestId('workload-inspector')).getAllByText('node-svc-10').length
    ).toBeGreaterThanOrEqual(2);
    view.unmount();
  });

  it('switching to Events before settle makes one Deployment GET, one core pod LIST, and zero metrics requests', async () => {
    vi.useFakeTimers();
    const dep = makeDeployment('svc-00', 'uid-0');
    depMap.set('svc-00', dep.jsonData as any);

    const view = renderFrame(
      <WorkloadKindInspectorFrame>
        <table>
          <tbody>
            <tr>
              <td>
                <Link kubeObject={dep} />
              </td>
            </tr>
          </tbody>
        </table>
      </WorkloadKindInspectorFrame>
    );

    const link = screen.getByRole('link', { name: 'svc-00' });
    link.focus();
    fireEvent.keyDown(link, { key: 'Enter' });
    fireEvent.click(
      within(screen.getByTestId('workload-inspector')).getByRole('tab', { name: 'Events' })
    );

    await act(async () => {
      await vi.advanceTimersByTimeAsync(260);
    });
    await flushWatchReady();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(50);
    });
    await flushWatchReady();

    const counts = classifyRequests(requests);
    expect(counts.deploymentGets.map(r => r.url)).toEqual([
      'apis/apps/v1/namespaces/shop/deployments/svc-00',
    ]);
    expect(counts.corePodLists.map(r => r.url)).toEqual([
      'api/v1/namespaces/shop/pods?labelSelector=app%3Dsvc-00',
    ]);
    expect(counts.podMetrics).toHaveLength(0);
    view.unmount();
  });

  it('for synchronous (non-lazy) StatefulSet Details, still reads the object and pods once each', async () => {
    vi.useFakeTimers();
    const sts = makeStatefulSet('db', 'sts-db');
    stsMap.set('db', sts.jsonData as any);

    const view = renderFrame(
      <WorkloadKindInspectorFrame>
        <table>
          <tbody>
            <tr>
              <td>
                <Link kubeObject={sts} />
              </td>
            </tr>
          </tbody>
        </table>
      </WorkloadKindInspectorFrame>
    );

    fireEvent.click(screen.getByRole('link', { name: 'db' }));

    await act(async () => {
      await vi.advanceTimersByTimeAsync(260);
    });
    await flushWatchReady();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(50);
    });
    await flushWatchReady();

    const counts = classifyRequests(requests);
    expect(counts.statefulSetGets.map(r => r.url)).toEqual([
      'apis/apps/v1/namespaces/shop/statefulsets/db',
    ]);
    expect(counts.corePodLists.map(r => r.url)).toEqual([
      'api/v1/namespaces/shop/pods?labelSelector=app%3Ddb',
    ]);
    expect(
      within(screen.getByTestId('workload-inspector')).getAllByText('node-db').length
    ).toBeGreaterThanOrEqual(2);
    view.unmount();
  });

  it('preserves live watch MODIFIED, 410 watch recovery, DELETED, 404, UID replacement, and 403 pods banner', async () => {
    vi.useFakeTimers();
    const dep = makeDeployment('api', 'uid-orig', '100', 2, 2);
    depMap.set('api', dep.jsonData as any);

    const view = renderFrame(
      <WorkloadKindInspectorFrame>
        <table>
          <tbody>
            <tr>
              <td>
                <Link kubeObject={dep} />
              </td>
            </tr>
          </tbody>
        </table>
      </WorkloadKindInspectorFrame>
    );

    fireEvent.click(screen.getByRole('link', { name: 'api' }));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(260);
    });
    await flushWatchReady();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(50);
    });
    await flushWatchReady();

    const depWatch = [...watchConnections].reverse().find(w => w.url.includes('deployments'));
    expect(depWatch).toBeDefined();
    expect(classifyRequests(requests).deploymentGets).toHaveLength(1);

    // 1. Live watch MODIFIED updates replicas in the inspector with 0 extra GETs
    const updated = makeDeploymentJson('api', 'uid-orig', '101', 3, 3);
    depMap.set('api', updated);
    await act(async () => {
      depWatch!.onMessage({ type: 'MODIFIED', object: updated });
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(within(screen.getByTestId('workload-inspector')).getByText('3/3')).toBeInTheDocument();
    expect(classifyRequests(requests).deploymentGets).toHaveLength(1);

    // 2. Watch 410 ERROR still triggers useKubeObject recovery snapshot
    await act(async () => {
      depWatch!.onMessage({ type: 'ERROR', object: { code: 410 } });
      await vi.advanceTimersByTimeAsync(0);
    });
    await flushWatchReady();
    expect(classifyRequests(requests).deploymentRecoveryLists.length).toBeGreaterThanOrEqual(1);

    // 3. Watch DELETED marks Deleted from cluster and hides the footer
    const latestDepWatch = [...watchConnections].reverse().find(w => w.url.includes('deployments'));
    await act(async () => {
      latestDepWatch!.onMessage({ type: 'DELETED', object: updated });
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(
      within(screen.getByTestId('workload-inspector')).getByText('Deleted from cluster')
    ).toBeInTheDocument();
    expect(screen.queryByTestId('workload-inspector-footer')).not.toBeInTheDocument();
    view.unmount();

    // 4. 404 on post-handshake GET
    requests = [];
    readyCallbacks = [];
    firedReadyKeys = new Set();
    watchConnections = [];
    depMap.clear();
    podListError = new ApiError('Forbidden', { status: 403, cluster: 'prod-eu' });

    const goneDep = makeDeployment('gone', 'uid-gone');
    const view404 = renderFrame(
      <WorkloadKindInspectorFrame>
        <table>
          <tbody>
            <tr>
              <td>
                <Link kubeObject={goneDep} />
              </td>
            </tr>
          </tbody>
        </table>
      </WorkloadKindInspectorFrame>
    );

    fireEvent.click(screen.getByRole('link', { name: 'gone' }));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(260);
    });
    await flushWatchReady();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(50);
    });
    await flushWatchReady();

    // On 404, useKubeObject retires generation 1 and opens a generation-2 watch for recreation,
    // which reconciles once more on ready. Confirm Deleted from cluster and one core pod LIST.
    expect(classifyRequests(requests).deploymentGets.length).toBeGreaterThanOrEqual(1);
    expect(classifyRequests(requests).corePodLists).toHaveLength(1);
    expect(
      within(screen.getByTestId('workload-inspector')).getByText('Deleted from cluster')
    ).toBeInTheDocument();
    view404.unmount();

    // 5. Raw UID replacement on post-handshake GET
    requests = [];
    readyCallbacks = [];
    firedReadyKeys = new Set();
    watchConnections = [];
    const oldDep = makeDeployment('recreated', 'uid-old', '100');
    const newDepJson = makeDeploymentJson('recreated', 'uid-new', '200');
    depMap.set('recreated', newDepJson);

    const viewUid = renderFrame(
      <WorkloadKindInspectorFrame>
        <table>
          <tbody>
            <tr>
              <td>
                <Link kubeObject={oldDep} />
              </td>
            </tr>
          </tbody>
        </table>
      </WorkloadKindInspectorFrame>
    );

    fireEvent.click(screen.getByRole('link', { name: 'recreated' }));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(260);
    });
    await flushWatchReady();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(50);
    });
    await flushWatchReady();

    // Because the recreated object also advanced resourceVersion (100 -> 200) before any watch
    // event arrived, useKubeObject rotates the watch generation and reconciles once more.
    expect(classifyRequests(requests).deploymentGets.length).toBeGreaterThanOrEqual(1);
    expect(
      within(screen.getByTestId('workload-inspector')).getByText('Deleted from cluster')
    ).toBeInTheDocument();
    viewUid.unmount();

    // 6. 403 on Pod.useList shows pods-unreadable banner on live object
    requests = [];
    readyCallbacks = [];
    firedReadyKeys = new Set();
    watchConnections = [];
    const liveDep = makeDeployment('restricted', 'uid-restricted', '100');
    depMap.set('restricted', liveDep.jsonData as any);

    const view403 = renderFrame(
      <WorkloadKindInspectorFrame>
        <table>
          <tbody>
            <tr>
              <td>
                <Link kubeObject={liveDep} />
              </td>
            </tr>
          </tbody>
        </table>
      </WorkloadKindInspectorFrame>
    );

    fireEvent.click(screen.getByRole('link', { name: 'restricted' }));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(260);
    });
    await flushWatchReady();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(50);
    });
    await flushWatchReady();

    expect(classifyRequests(requests).deploymentGets).toHaveLength(1);
    expect(classifyRequests(requests).corePodLists).toHaveLength(1);
    expect(
      within(screen.getByTestId('workload-inspector')).getByText(
        /Pods could not be read, so pod reasons, node, and restarts may be missing/i
      )
    ).toBeInTheDocument();
    view403.unmount();
  });
});
