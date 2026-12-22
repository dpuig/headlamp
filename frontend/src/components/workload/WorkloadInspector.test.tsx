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
import { act, fireEvent, render, screen } from '@testing-library/react';
import CronJob from '../../lib/k8s/cronJob';
import Deployment from '../../lib/k8s/deployment';
import Pod from '../../lib/k8s/pod';
import type { Workload } from '../../lib/k8s/Workload';
import type { WorkloadHealth } from '../../lib/k8s/workloadHealth';
import { createMuiTheme } from '../../lib/themes';
import { TestContext } from '../../test';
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

function renderInspector(props: React.ComponentProps<typeof WorkloadInspector>) {
  const wrap = (p: React.ComponentProps<typeof WorkloadInspector>) => (
    <TestContext routerMap={{ cluster: 'prod-eu' }} urlPrefix="/c">
      <ThemeProvider theme={createMuiTheme({ name: 'Test', layout: 'sections' })}>
        <WorkloadInspector {...p} />
      </ThemeProvider>
    </TestContext>
  );
  const result = render(wrap(props));
  return {
    ...result,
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
});
