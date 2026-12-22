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
import { useLocation } from 'react-router-dom';
import CronJob from '../../lib/k8s/cronJob';
import DaemonSet from '../../lib/k8s/daemonSet';
import Deployment from '../../lib/k8s/deployment';
import Job from '../../lib/k8s/job';
import Pod from '../../lib/k8s/pod';
import ReplicaSet from '../../lib/k8s/replicaSet';
import StatefulSet from '../../lib/k8s/statefulSet';
import type { Workload } from '../../lib/k8s/Workload';
import type { WorkloadHealth } from '../../lib/k8s/workloadHealth';
import { createMuiTheme } from '../../lib/themes';
import { TestContext } from '../../test';
import { Activity } from '../activity/Activity';
import ActionsNotifier from '../common/ActionsNotifier';
import { MainInfoHeader } from '../common/Resource/MainInfoSection/MainInfoSectionHeader';
import WorkloadInspector from './WorkloadInspector';

const workloadLogsMounts = vi.fn();
const workloadLogsUnmounts = vi.fn();
const eventsMounts = vi.fn();
const detailsMounts = vi.fn();
const editorMounts = vi.fn();

vi.mock('../common/Resource/LogsButton', async () => {
  const actual = await vi.importActual<typeof import('../common/Resource/LogsButton')>(
    '../common/Resource/LogsButton'
  );
  const React = await import('react');
  return {
    ...actual,
    WorkloadLogs: (props: { item: Workload; initialPodName?: string; compact?: boolean }) => {
      React.useEffect(() => {
        workloadLogsMounts({
          name: props.item.metadata.name,
          uid: props.item.metadata.uid,
          initialPodName: props.initialPodName,
          compact: props.compact,
        });
        return () => {
          workloadLogsUnmounts(props.item.metadata.uid);
        };
      }, [props.item.metadata.name, props.item.metadata.uid, props.initialPodName, props.compact]);
      return (
        <div
          data-testid="mock-workload-logs"
          data-uid={props.item.metadata.uid}
          data-initial-pod={props.initialPodName ?? ''}
          data-compact={String(Boolean(props.compact))}
        >
          Logs for {props.item.metadata.name}
          <button
            type="button"
            onClick={() =>
              Activity.launch({
                id: `logs-${props.item.metadata.uid}`,
                title: `Logs: ${props.item.metadata.name}`,
                location: 'full',
                content: <div>Expanded logs</div>,
              })
            }
          >
            Expand
          </button>
        </div>
      );
    },
  };
});

vi.mock('../common/ObjectEventList', () => ({
  default: ({ object }: { object: Workload }) => {
    eventsMounts(object.metadata.uid);
    return <div data-testid="mock-events">Events for {object.metadata.name}</div>;
  },
}));

vi.mock('../resourceMap/details/KubeNodeDetails', () => ({
  KubeObjectDetails: ({ resource }: { resource: Workload }) => {
    detailsMounts(resource.metadata.uid);
    return <div data-testid="mock-details">Details for {resource.metadata.name}</div>;
  },
}));

vi.mock('../common/Resource/EditorDialog', () => ({
  default: ({ item, onSave }: { item: any; onSave: any }) => {
    editorMounts({ uid: item?.metadata?.uid, readOnly: onSave === null });
    return (
      <div data-testid="mock-yaml" data-readonly={String(onSave === null)}>
        YAML for {item?.metadata?.name}
      </div>
    );
  },
}));

const OLD = '2026-01-01T02:00:00Z';

function makeDeployment(name: string, uid: string) {
  return new Deployment(
    {
      kind: 'Deployment',
      metadata: { name, namespace: 'data', uid, creationTimestamp: OLD, generation: 1 },
      spec: { replicas: 2, selector: { matchLabels: { app: name } } },
      status: { replicas: 2, readyReplicas: 0 },
    } as any,
    'prod-eu'
  );
}

function makeCronJob(name: string, uid: string) {
  return new CronJob(
    {
      kind: 'CronJob',
      metadata: { name, namespace: 'data', uid, creationTimestamp: OLD },
      spec: { schedule: '*/5 * * * *' },
      status: {},
    } as any,
    'prod-eu'
  );
}

function makePod(name: string, ready: boolean, waitingReason?: string) {
  return new Pod(
    {
      kind: 'Pod',
      metadata: { name, namespace: 'data', uid: `pod-${name}`, creationTimestamp: OLD },
      spec: { nodeName: 'worker-02', containers: [{ name: 'app' }] },
      status: {
        phase: 'Running',
        conditions: [{ type: 'Ready', status: ready ? 'True' : 'False' }],
        containerStatuses: [
          {
            name: 'app',
            ready,
            restartCount: ready ? 0 : 5,
            state: waitingReason ? { waiting: { reason: waitingReason } } : { running: {} },
          },
        ],
      },
    } as any,
    'prod-eu'
  );
}

function renderInspector(
  props: React.ComponentProps<typeof WorkloadInspector>,
  extraChildren?: React.ReactNode
) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrap = (p: React.ComponentProps<typeof WorkloadInspector>) => (
    <QueryClientProvider client={queryClient}>
      <TestContext routerMap={{ cluster: 'prod-eu' }} urlPrefix="/c">
        <ThemeProvider theme={createMuiTheme({ name: 'Test', layout: 'sections' })}>
          <WorkloadInspector {...p} />
          {extraChildren}
        </ThemeProvider>
      </TestContext>
    </QueryClientProvider>
  );
  const result = render(wrap(props));
  return {
    ...result,
    queryClient,
    rerenderWith: (next: React.ComponentProps<typeof WorkloadInspector>) =>
      result.rerender(wrap(next)),
  };
}

describe('WorkloadInspector', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    workloadLogsMounts.mockClear();
    workloadLogsUnmounts.mockClear();
    eventsMounts.mockClear();
    detailsMounts.mockClear();
    editorMounts.mockClear();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('picks first tab for failed, starting, healthy, and failed CronJob, and never switches on later state change', () => {
    const depFail = makeDeployment('crasher', 'uid-fail');
    const healthyPod = makePod('crasher-ok', true);
    const badPod = makePod('crasher-bad', false, 'CrashLoopBackOff');

    // 1. Failed Deployment -> Logs tab, pre-selecting failing pod in compact mode
    const { rerenderWith, unmount } = renderInspector({
      item: depFail,
      health: { category: 'failed', ready: 0, total: 1, reason: 'CrashLoopBackOff' },
      pods: [healthyPod, badPod],
      podsWereRead: true,
      onClose: vi.fn(),
    });

    const logsTab = screen.getByRole('tab', { name: /Logs/i });
    expect(logsTab).toHaveAttribute('aria-selected', 'true');
    expect(screen.queryByTestId('mock-events')).not.toBeInTheDocument();
    expect(screen.queryByTestId('mock-details')).not.toBeInTheDocument();

    act(() => {
      vi.advanceTimersByTime(250);
    });
    expect(screen.getByTestId('mock-workload-logs')).toHaveAttribute(
      'data-initial-pod',
      'crasher-bad'
    );
    expect(screen.getByTestId('mock-workload-logs')).toHaveAttribute('data-compact', 'true');

    // State changes from failed -> healthy for the same uid: active tab stays on Logs!
    rerenderWith({
      item: depFail,
      health: { category: 'healthy', ready: 1, total: 1 },
      pods: [healthyPod],
      podsWereRead: true,
      onClose: vi.fn(),
    });
    expect(screen.getByRole('tab', { name: /Logs/i })).toHaveAttribute('aria-selected', 'true');

    // User switches to YAML, then state changes back to failed -> stays on YAML!
    fireEvent.click(screen.getByRole('tab', { name: /YAML/i }));
    expect(screen.getByRole('tab', { name: /YAML/i })).toHaveAttribute('aria-selected', 'true');
    rerenderWith({
      item: depFail,
      health: { category: 'failed', ready: 0, total: 1, reason: 'OOMKilled' },
      pods: [badPod],
      podsWereRead: true,
      onClose: vi.fn(),
    });
    expect(screen.getByRole('tab', { name: /YAML/i })).toHaveAttribute('aria-selected', 'true');
    unmount();

    // 2. Starting Deployment -> Events tab
    const depStart = makeDeployment('starter', 'uid-start');
    const startView = renderInspector({
      item: depStart,
      health: { category: 'transitional', change: 'starting', ready: 0, total: 2 },
      pods: [],
      podsWereRead: true,
      onClose: vi.fn(),
    });
    expect(screen.getByRole('tab', { name: /Events/i })).toHaveAttribute('aria-selected', 'true');
    startView.unmount();

    // 3. Healthy Deployment -> Details tab
    const depOk = makeDeployment('web', 'uid-ok');
    const okView = renderInspector({
      item: depOk,
      health: { category: 'healthy', ready: 2, total: 2 },
      pods: [healthyPod],
      podsWereRead: true,
      onClose: vi.fn(),
    });
    expect(screen.getByRole('tab', { name: /Details/i })).toHaveAttribute('aria-selected', 'true');
    okView.unmount();

    // 4. Failed CronJob -> NO Logs tab, starts on Events
    const cjFail = makeCronJob('nightly-ledger', 'uid-cj');
    const cjView = renderInspector({
      item: cjFail,
      health: { category: 'failed', reason: 'Failed' },
      pods: [],
      podsWereRead: true,
      onClose: vi.fn(),
    });
    expect(screen.queryByRole('tab', { name: /Logs/i })).not.toBeInTheDocument();
    expect(screen.getByRole('tab', { name: /Events/i })).toHaveAttribute('aria-selected', 'true');
    cjView.unmount();
  });

  it('ten quick item changes read logs for the last item only after 250 ms', () => {
    const failedHealth: WorkloadHealth = {
      category: 'failed',
      ready: 0,
      total: 1,
      reason: 'CrashLoopBackOff',
    };

    const first = makeDeployment('app-0', 'uid-0');
    const { rerenderWith } = renderInspector({
      item: first,
      health: failedHealth,
      pods: [],
      podsWereRead: true,
      onClose: vi.fn(),
    });

    for (let i = 1; i < 10; i++) {
      act(() => {
        vi.advanceTimersByTime(50);
      });
      rerenderWith({
        item: makeDeployment(`app-${i}`, `uid-${i}`),
        health: failedHealth,
        pods: [],
        podsWereRead: true,
        onClose: vi.fn(),
      });
    }

    // Nothing mounted yet while moving quickly
    expect(workloadLogsMounts).toHaveBeenCalledTimes(0);

    // After 250 ms of staying on app-9, only app-9 mounts and reads logs
    act(() => {
      vi.advanceTimersByTime(250);
    });
    expect(workloadLogsMounts).toHaveBeenCalledTimes(1);
    expect(workloadLogsMounts).toHaveBeenCalledWith(
      expect.objectContaining({ name: 'app-9', uid: 'uid-9' })
    );
  });

  it('switches to read-only YAML and disables live tabs when deleted, and warns when pods could not be read', () => {
    const dep = makeDeployment('api', 'uid-api');
    const { rerenderWith } = renderInspector({
      item: dep,
      health: { category: 'failed', ready: 0, total: 1 },
      pods: undefined,
      podsWereRead: false,
      onClose: vi.fn(),
    });

    expect(screen.getByText(/Pods could not be read/i)).toBeInTheDocument();

    rerenderWith({
      item: dep,
      health: { category: 'failed', ready: 0, total: 1 },
      pods: undefined,
      podsWereRead: true,
      isDeleted: true,
      onClose: vi.fn(),
    });

    expect(screen.getByText(/Deleted from cluster/i)).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: /YAML/i })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('tab', { name: /Logs/i })).toBeDisabled();
    expect(screen.getByRole('tab', { name: /Events/i })).toBeDisabled();
    expect(screen.getByRole('tab', { name: /Details/i })).toBeDisabled();
    expect(screen.getByTestId('mock-yaml')).toHaveAttribute('data-readonly', 'true');
  });

  it('picks a failing pod over a completed pod first, and falls back to a starting pod via getWorkloadHealth', () => {
    const completedPod = new Pod(
      {
        kind: 'Pod',
        metadata: {
          name: 'job-step-done',
          namespace: 'data',
          uid: 'pod-done',
          creationTimestamp: OLD,
        },
        spec: { nodeName: 'worker-01', containers: [{ name: 'app' }] },
        status: {
          phase: 'Succeeded',
          containerStatuses: [
            {
              name: 'app',
              ready: false,
              restartCount: 0,
              state: { terminated: { exitCode: 0, reason: 'Completed' } },
            },
          ],
        },
      } as any,
      'prod-eu'
    );
    const failedPod = makePod('job-step-failed', false, 'CrashLoopBackOff');
    const startingPod = new Pod(
      {
        kind: 'Pod',
        metadata: {
          name: 'job-step-starting',
          namespace: 'data',
          uid: 'pod-start',
          creationTimestamp: new Date().toISOString(),
        },
        spec: { nodeName: 'worker-02', containers: [{ name: 'app' }] },
        status: {
          phase: 'Pending',
          containerStatuses: [
            {
              name: 'app',
              ready: false,
              restartCount: 0,
              state: { waiting: { reason: 'ContainerCreating' } },
            },
          ],
        },
      } as any,
      'prod-eu'
    );

    const dep = makeDeployment('two-step', 'uid-two-step');
    const firstRun = renderInspector({
      item: dep,
      health: { category: 'failed', ready: 0, total: 1, reason: 'CrashLoopBackOff' },
      pods: [completedPod, failedPod],
      podsWereRead: true,
      onClose: vi.fn(),
    });
    act(() => {
      vi.advanceTimersByTime(250);
    });
    expect(screen.getByTestId('mock-workload-logs')).toHaveAttribute(
      'data-initial-pod',
      'job-step-failed'
    );
    firstRun.unmount();

    // When no pod is failed/degraded, pick a starting pod over a completed pod
    const secondRun = renderInspector({
      item: makeDeployment('two-step-2', 'uid-two-step-2'),
      health: { category: 'degraded', ready: 1, total: 2 },
      pods: [completedPod, startingPod],
      podsWereRead: true,
      onClose: vi.fn(),
    });
    act(() => {
      vi.advanceTimersByTime(250);
    });
    expect(screen.getByTestId('mock-workload-logs')).toHaveAttribute(
      'data-initial-pod',
      'job-step-starting'
    );
    secondRun.unmount();
  });

  it('shows the exact footer actions supported by each workload kind and hides the footer when deleted', () => {
    const cases: Array<{
      item: Workload;
      expectedFooter: string[];
      expectedMore: string[];
    }> = [
      {
        item: makeDeployment('dep-a', 'uid-k1'),
        expectedFooter: ['Restart', 'Scale', 'Delete', 'More'],
        expectedMore: ['Edit YAML', 'Rollback'],
      },
      {
        item: new StatefulSet(
          {
            kind: 'StatefulSet',
            metadata: { name: 'sts-a', namespace: 'data', uid: 'uid-k2', creationTimestamp: OLD },
            spec: { replicas: 3 },
            status: {},
          } as any,
          'prod-eu'
        ),
        expectedFooter: ['Restart', 'Scale', 'Delete', 'More'],
        expectedMore: ['Edit YAML', 'Rollback'],
      },
      {
        item: new DaemonSet(
          {
            kind: 'DaemonSet',
            metadata: { name: 'ds-a', namespace: 'ops', uid: 'uid-k3', creationTimestamp: OLD },
            spec: {},
            status: {},
          } as any,
          'prod-eu'
        ),
        expectedFooter: ['Restart', 'Delete', 'More'],
        expectedMore: ['Edit YAML', 'Rollback'],
      },
      {
        item: new ReplicaSet(
          {
            kind: 'ReplicaSet',
            metadata: { name: 'rs-a', namespace: 'data', uid: 'uid-k4', creationTimestamp: OLD },
            spec: { replicas: 2 },
            status: {},
          } as any,
          'prod-eu'
        ),
        expectedFooter: ['Scale', 'Delete', 'More'],
        expectedMore: ['Edit YAML'],
      },
      {
        item: new Job(
          {
            kind: 'Job',
            metadata: { name: 'job-a', namespace: 'data', uid: 'uid-k5', creationTimestamp: OLD },
            spec: {},
            status: {},
          } as any,
          'prod-eu'
        ),
        expectedFooter: ['Delete', 'More'],
        expectedMore: ['Edit YAML'],
      },
      {
        item: makeCronJob('cj-a', 'uid-k6'),
        expectedFooter: ['Delete', 'More'],
        expectedMore: ['Edit YAML'],
      },
    ];

    for (const c of cases) {
      c.item.getAuthorization = vi.fn(async () => ({ status: { allowed: true, reason: '' } }));
      const view = renderInspector({
        item: c.item,
        health: { category: 'healthy' },
        onClose: vi.fn(),
      });

      const footer = screen.getByTestId('workload-inspector-footer');
      const buttonLabels = within(footer)
        .getAllByRole('button')
        .map(b => b.textContent?.trim());
      expect(buttonLabels).toEqual(c.expectedFooter);

      fireEvent.click(within(footer).getByRole('button', { name: /More/i }));
      const menu = screen.getByRole('menu');
      const menuLabels = within(menu)
        .getAllByRole('menuitem')
        .map(m => m.textContent?.trim());
      expect(menuLabels).toEqual(c.expectedMore);

      view.unmount();
    }

    // Deleted item has no footer
    const deletedDep = makeDeployment('gone', 'uid-gone');
    const deletedView = renderInspector({
      item: deletedDep,
      health: { category: 'failed' },
      isDeleted: true,
      onClose: vi.fn(),
    });
    expect(screen.queryByTestId('workload-inspector-footer')).not.toBeInTheDocument();
    deletedView.unmount();
  });

  it('Restart from the inspector opens confirmation dialog and keeps location unchanged after confirm', async () => {
    vi.useRealTimers();
    const dep = makeDeployment('api', 'uid-restart');
    dep.getAuthorization = vi.fn(async () => ({ status: { allowed: true, reason: '' } }));
    dep.patch = vi.fn(async () => ({}));

    function LocationReadout() {
      const loc = useLocation();
      return <div data-testid="current-path">{loc.pathname}</div>;
    }

    renderInspector(
      {
        item: dep,
        health: { category: 'healthy', ready: 2, total: 2 },
        onClose: vi.fn(),
      },
      <>
        <ActionsNotifier />
        <LocationReadout />
      </>
    );

    const beforePath = screen.getByTestId('current-path').textContent;
    const footer = screen.getByTestId('workload-inspector-footer');
    const restartBtn = within(footer).getByRole('button', { name: 'Restart' });
    await waitFor(() => expect(restartBtn).toBeEnabled(), { timeout: 2000 });

    fireEvent.click(restartBtn);
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText(/Are you sure you want to restart api/i)).toBeInTheDocument();

    fireEvent.click(within(dialog).getByTestId('confirm-button'));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(screen.getByTestId('current-path').textContent).toBe(beforePath);
  });

  it('disables a refused verb with aria-describedby reason text and keeps check errors usable', async () => {
    vi.useRealTimers();
    const dep = makeDeployment('web', 'uid-refused');
    dep.getAuthorization = vi.fn(async (verb: string, opts?: { subresource?: string }) => {
      if (verb === 'patch' && !opts?.subresource) {
        return { status: { allowed: false, reason: 'RBAC denied' } };
      }
      if (verb === 'update') {
        return { status: { allowed: false, reason: 'RBAC denied' } };
      }
      if (verb === 'delete') {
        throw new Error('SSAR 500');
      }
      return { status: { allowed: true, reason: '' } };
    });

    renderInspector({
      item: dep,
      health: { category: 'healthy', ready: 2, total: 2 },
      onClose: vi.fn(),
    });

    const footer = screen.getByTestId('workload-inspector-footer');
    const restartBtn = within(footer).getByRole('button', { name: 'Restart' });
    const scaleBtn = within(footer).getByRole('button', { name: 'Scale' });
    const deleteBtn = within(footer).getByRole('button', { name: 'Delete' });

    await waitFor(() => expect(scaleBtn).toBeEnabled(), { timeout: 2000 });

    // Refused verb: disabled + aria-describedby pointing at reason text
    expect(restartBtn).toBeDisabled();
    const describedById = restartBtn.getAttribute('aria-describedby');
    expect(describedById).toBeTruthy();
    const reasonEl = document.getElementById(describedById!);
    expect(reasonEl?.textContent).toMatch(/Needs patch on deployments in data/i);

    // Check failure: button stays usable AND opens the real delete dialog so the server decides
    expect(deleteBtn).toBeEnabled();
    fireEvent.click(deleteBtn);
    const deleteDialog = await screen.findByRole('dialog');
    expect(
      within(deleteDialog).getByText(/Are you sure you want to delete item web/i)
    ).toBeInTheDocument();
    fireEvent.click(within(deleteDialog).getByRole('button', { name: /Cancel/i }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());

    // Refused verb inside More menu: disabled + aria-describedby pointing at reason text
    fireEvent.click(within(footer).getByRole('button', { name: /More/i }));
    const editItem = screen.getByRole('menuitem', { name: /Edit YAML/i });
    expect(editItem).toHaveAttribute('aria-disabled', 'true');
    const editDescribedId = editItem.getAttribute('aria-describedby');
    expect(editDescribedId).toBeTruthy();
    expect(document.getElementById(editDescribedId!)?.textContent).toMatch(
      /Needs update on deployments in data/i
    );
  });

  it('sends no authorization checks while moving quickly through ten items, and one set for the last item', async () => {
    const authSpies: Array<ReturnType<typeof vi.fn>> = [];
    const makeCheckedDep = (i: number) => {
      const dep = makeDeployment(`fast-${i}`, `uid-fast-${i}`);
      const spy = vi.fn(async () => ({ status: { allowed: true, reason: '' } }));
      dep.getAuthorization = spy;
      authSpies.push(spy);
      return dep;
    };

    const { rerenderWith } = renderInspector({
      item: makeCheckedDep(0),
      health: { category: 'healthy', ready: 1, total: 1 },
      onClose: vi.fn(),
    });

    for (let i = 1; i < 10; i++) {
      act(() => {
        vi.advanceTimersByTime(50);
      });
      rerenderWith({
        item: makeCheckedDep(i),
        health: { category: 'healthy', ready: 1, total: 1 },
        onClose: vi.fn(),
      });
    }

    for (let i = 0; i < 10; i++) {
      expect(authSpies[i]).toHaveBeenCalledTimes(0);
    }

    await act(async () => {
      vi.advanceTimersByTime(250);
      await Promise.resolve();
    });

    for (let i = 0; i < 9; i++) {
      expect(authSpies[i]).toHaveBeenCalledTimes(0);
    }
    // 4 unique checks for Deployment: patch, patch/scale, update, delete (once each)
    expect(authSpies[9]).toHaveBeenCalledTimes(4);
  });

  it('hides built-in header actions in the inspector Details tab while keeping them on the full details page', async () => {
    vi.useRealTimers();
    const dep = makeDeployment('web', 'uid-header-check');
    dep.getAuthorization = vi.fn(async () => ({ status: { allowed: true, reason: '' } }));

    // 1. Full details page (no inspector context): MainInfoHeader shows built-in action buttons
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const theme = createMuiTheme({ name: 'Test', layout: 'sections' });
    const fullPage = render(
      <QueryClientProvider client={queryClient}>
        <TestContext routerMap={{ cluster: 'prod-eu' }} urlPrefix="/c">
          <ThemeProvider theme={theme}>
            <MainInfoHeader
              resource={dep}
              actions={[
                <button key="custom-built-in" type="button">
                  Logs
                </button>,
              ]}
            />
          </ThemeProvider>
        </TestContext>
      </QueryClientProvider>
    );
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Restart' })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Delete' })).toBeInTheDocument();
    });
    fullPage.unmount();

    // 2. Inside WorkloadInspector Details tab: MainInfoHeader renders no built-in action buttons
    const { DetailsHeaderActionsContext } = await import(
      '../common/Resource/MainInfoSection/MainInfoSectionHeader'
    );
    const inInspector = render(
      <QueryClientProvider client={queryClient}>
        <TestContext routerMap={{ cluster: 'prod-eu' }} urlPrefix="/c">
          <ThemeProvider theme={theme}>
            <DetailsHeaderActionsContext.Provider value={{ hideBuiltInActions: true }}>
              <MainInfoHeader
                resource={dep}
                actions={[
                  <button key="custom-built-in" type="button">
                    Logs
                  </button>,
                ]}
              />
            </DetailsHeaderActionsContext.Provider>
          </ThemeProvider>
        </TestContext>
      </QueryClientProvider>
    );
    expect(screen.queryByRole('button', { name: 'Restart' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Delete' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Logs' })).not.toBeInTheDocument();
    inInspector.unmount();
  });

  it('isolates its stacking context at z-index 0 so full-size Activities paint above Details, Logs, and YAML', () => {
    const dep = makeDeployment('api', 'uid-stacking');
    dep.getAuthorization = vi.fn(async () => ({ status: { allowed: true, reason: '' } }));

    renderInspector({
      item: dep,
      health: { category: 'healthy', ready: 2, total: 2 },
      onClose: vi.fn(),
    });

    const inspector = screen.getByTestId('workload-inspector');
    const style = window.getComputedStyle(inspector);
    expect(style.isolation).toBe('isolate');
    expect(style.position).toBe('relative');
    expect(style.zIndex).toBe('0');
  });

  it('returns focus to More after closing the Edit YAML full-size Activity', async () => {
    vi.useRealTimers();
    Activity.reset();
    try {
      const dep = makeDeployment('api', 'uid-edit-focus');
      dep.getAuthorization = vi.fn(async () => ({ status: { allowed: true, reason: '' } }));

      renderInspector({
        item: dep,
        health: { category: 'healthy', ready: 2, total: 2 },
        onClose: vi.fn(),
      });

      const footer = screen.getByTestId('workload-inspector-footer');
      const moreBtn = within(footer).getByRole('button', { name: /More/i });
      await waitFor(
        () => expect(within(footer).getByRole('button', { name: 'Restart' })).toBeEnabled(),
        { timeout: 2000 }
      );

      fireEvent.click(moreBtn);
      const editItem = await screen.findByRole('menuitem', { name: /Edit YAML/i });
      fireEvent.click(editItem);

      // Simulate EditButton launching the full-size edit Activity after fetching latest resource
      act(() => {
        Activity.launch({
          id: 'edit-uid-edit-focus',
          title: 'Edit: api',
          location: 'full',
          content: <div>Editor</div>,
        });
      });

      // Focus moves out of the inspector (e.g. into the editor, then falls to body on close)
      (document.activeElement as HTMLElement | null)?.blur?.();
      expect(document.activeElement).not.toBe(moreBtn);

      act(() => {
        Activity.close('edit-uid-edit-focus');
      });

      await waitFor(() => expect(document.activeElement).toBe(moreBtn));
    } finally {
      Activity.reset();
    }
  });

  it('returns focus to Expand after closing the expanded Logs full-size Activity', async () => {
    vi.useRealTimers();
    Activity.reset();
    try {
      const dep = makeDeployment('crasher', 'uid-expand-focus');
      dep.getAuthorization = vi.fn(async () => ({ status: { allowed: true, reason: '' } }));

      renderInspector({
        item: dep,
        health: { category: 'failed', ready: 0, total: 1, reason: 'CrashLoopBackOff' },
        pods: [makePod('crasher-1', false, 'CrashLoopBackOff')],
        onClose: vi.fn(),
      });

      const expandBtn = await screen.findByRole('button', { name: 'Expand' }, { timeout: 2000 });
      fireEvent.click(expandBtn);

      // Focus moves out of the inspector while expanded Logs Activity is open
      (document.activeElement as HTMLElement | null)?.blur?.();
      expect(document.activeElement).not.toBe(expandBtn);

      act(() => {
        Activity.close('logs-uid-expand-focus');
      });

      await waitFor(() => expect(document.activeElement).toBe(expandBtn));
    } finally {
      Activity.reset();
    }
  });
});
