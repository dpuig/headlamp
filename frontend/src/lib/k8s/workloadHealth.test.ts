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

import App from '../../App';
import CronJob from './cronJob';
import DaemonSet from './daemonSet';
import Deployment from './deployment';
import Job from './job';
import LeaderWorkerSet from './leaderWorkerSet';
import Pod from './pod';
import ReplicaSet from './replicaSet';
import StatefulSet from './statefulSet';
import { createWorkloadIndex, getWorkloadHealth } from './workloadHealth';

// The whole app has to load first, because of a circular import.
// eslint-disable-next-line no-unused-vars
const DontDeleteMe = App;

const NOW = Date.parse('2026-01-01T12:00:00Z');
const ago = (minutes: number) => new Date(NOW - minutes * 60_000).toISOString();
/** Long enough ago to have started. */
const OLD = ago(600);
const FRESH = ago(1);

let nextUid = 0;

function make<T>(
  Class: new (json: any, cluster?: string) => T,
  kind: string,
  {
    metadata = {},
    cluster = 'test',
    ...rest
  }: { metadata?: any; spec?: any; status?: any; cluster?: string } = {}
): T {
  const uid = metadata.uid ?? `uid-${nextUid++}`;
  return new Class(
    {
      kind,
      metadata: {
        name: uid,
        namespace: 'default',
        generation: 1,
        creationTimestamp: OLD,
        ...metadata,
        uid,
      },
      ...rest,
    },
    cluster
  );
}

const ownedBy = (kind: string, uid: string) => ({
  ownerReferences: [{ apiVersion: 'v1', kind, name: uid, uid, controller: true }],
});

const deployment = (
  replicas: number,
  status: any,
  { metadata, spec }: { metadata?: any; spec?: any } = {}
) =>
  make(Deployment, 'Deployment', {
    metadata,
    spec: { replicas, ...spec },
    status: { observedGeneration: 1, ...status },
  });

/** Status of a deployment that runs its latest version everywhere. */
const settled = (ready: number) => ({
  replicas: ready,
  updatedReplicas: ready,
  readyReplicas: ready,
});

const waitingPod = (reason: string, createdAt = OLD) =>
  make(Pod, 'Pod', {
    metadata: { creationTimestamp: createdAt },
    spec: { containers: [{ name: 'c' }] },
    status: {
      phase: 'Pending',
      containerStatuses: [{ name: 'c', restartCount: 0, state: { waiting: { reason } } }],
    },
  });

const runningPod = (ready: boolean, metadata: any = {}) =>
  make(Pod, 'Pod', {
    metadata,
    spec: { containers: [{ name: 'c' }] },
    status: {
      phase: 'Running',
      conditions: [{ type: 'Ready', status: ready ? 'True' : 'False' }],
      containerStatuses: [{ name: 'c', ready, restartCount: 0, state: { running: {} } }],
    },
  });

const unschedulablePod = (createdAt: string) =>
  make(Pod, 'Pod', {
    metadata: { creationTimestamp: createdAt },
    spec: { containers: [{ name: 'c' }] },
    status: {
      phase: 'Pending',
      conditions: [{ type: 'PodScheduled', status: 'False', reason: 'Unschedulable' }],
    },
  });

const health = (item: any, pods?: Pod[]) => getWorkloadHealth(item, { pods, now: NOW });

describe('getWorkloadHealth', () => {
  describe('of a deployment', () => {
    it('is healthy when every replica is ready', () => {
      expect(health(deployment(2, settled(2)), [runningPod(true), runningPod(true)])).toEqual({
        category: 'healthy',
        ready: 2,
        total: 2,
      });
    });

    it('is healthy when it is scaled to 0', () => {
      expect(health(deployment(0, {}), [])).toEqual({ category: 'healthy', ready: 0, total: 0 });
    });

    it('is starting, not failed, right after it is created', () => {
      const item = deployment(1, { replicas: 1 }, { metadata: { creationTimestamp: FRESH } });

      expect(health(item, [waitingPod('ContainerCreating', FRESH)])).toEqual({
        category: 'transitional',
        change: 'starting',
        ready: 0,
        total: 1,
      });
      // Also before its first pod exists, and when the pods cannot be read.
      expect(health(item, [])).toMatchObject({ category: 'transitional', change: 'starting' });
      expect(health(item)).toMatchObject({ category: 'transitional', change: 'starting' });
    });

    it('is failed at once when its pods cannot start, with their reason', () => {
      const item = deployment(1, { replicas: 1 }, { metadata: { creationTimestamp: FRESH } });

      expect(health(item, [waitingPod('ImagePullBackOff', FRESH)])).toEqual({
        category: 'failed',
        reason: 'ImagePullBackOff',
        ready: 0,
        total: 1,
      });
    });

    it('is failed, not starting, when pods that were running are no longer ready', () => {
      expect(
        health(deployment(1, { replicas: 1, updatedReplicas: 1 }), [runningPod(false)])
      ).toEqual({ category: 'failed', reason: 'NotReady', ready: 0, total: 1 });
    });

    it('is degraded when some replicas work and others do not', () => {
      const pods = [runningPod(true), waitingPod('CrashLoopBackOff')];

      expect(health(deployment(2, { ...settled(2), readyReplicas: 1 }), pods)).toEqual({
        category: 'degraded',
        reason: 'CrashLoopBackOff',
        ready: 1,
        total: 2,
      });
    });

    it('is transitional while it scales up', () => {
      const pods = [runningPod(true), waitingPod('ContainerCreating', FRESH)];

      expect(health(deployment(2, { ...settled(2), readyReplicas: 1 }), pods)).toMatchObject({
        category: 'transitional',
        change: 'starting',
      });
    });

    describe('that changes to a new version while the old one is still ready', () => {
      const status = { replicas: 2, updatedReplicas: 1, readyReplicas: 1 };

      it('is updating', () => {
        const pods = [runningPod(true), waitingPod('ContainerCreating', FRESH)];
        expect(health(deployment(1, status), pods)).toEqual({
          category: 'transitional',
          change: 'updating',
          ready: 1,
          total: 1,
        });
      });

      it('is degraded when the new version cannot start', () => {
        const pods = [runningPod(true), waitingPod('ErrImagePull', FRESH)];
        expect(health(deployment(1, status), pods)).toEqual({
          category: 'degraded',
          reason: 'ErrImagePull',
          ready: 1,
          total: 1,
        });
      });

      it('is healthy when updates are paused on purpose', () => {
        const item = deployment(
          1,
          { replicas: 1, updatedReplicas: 0, readyReplicas: 1 },
          { spec: { paused: true } }
        );
        expect(health(item, [runningPod(true)])).toMatchObject({ category: 'healthy' });
      });
    });

    it('is updating when its controller has not seen the latest change', () => {
      const item = deployment(1, settled(1), { metadata: { generation: 2 } });
      expect(health(item, [runningPod(true)])).toMatchObject({
        category: 'transitional',
        change: 'updating',
      });
    });

    it('ignores pods that failed earlier when enough replicas are ready', () => {
      const evicted = make(Pod, 'Pod', { status: { phase: 'Failed', reason: 'Evicted' } });
      expect(health(deployment(1, settled(1)), [runningPod(true), evicted])).toMatchObject({
        category: 'healthy',
      });
    });

    it('ignores pods that failed earlier while it updates, and names them only as a last resort', () => {
      const evicted = make(Pod, 'Pod', { status: { phase: 'Failed', reason: 'Evicted' } });
      const updating = deployment(1, { replicas: 2, updatedReplicas: 1, readyReplicas: 1 });
      const pods = [evicted, runningPod(true), waitingPod('ContainerCreating', FRESH)];

      expect(health(updating, pods)).toMatchObject({
        category: 'transitional',
        change: 'updating',
      });
      expect(health(deployment(1, {}), [evicted])).toMatchObject({
        category: 'failed',
        reason: 'Evicted',
      });
    });

    it.each([
      [{ type: 'Progressing', status: 'False', reason: 'ProgressDeadlineExceeded' }],
      [{ type: 'ReplicaFailure', status: 'True', reason: 'FailedCreate' }],
    ])('is failed when the cluster reports $reason, also without its pods', condition => {
      const item = deployment(
        1,
        { conditions: [condition] },
        { metadata: { creationTimestamp: FRESH } }
      );
      expect(health(item)).toMatchObject({ category: 'failed', reason: condition.reason });
      expect(health(item, [])).toMatchObject({ category: 'failed', reason: condition.reason });
    });

    it('prefers the reason of a pod to the one of the deployment', () => {
      const item = deployment(1, {
        conditions: [{ type: 'Progressing', status: 'False', reason: 'ProgressDeadlineExceeded' }],
      });
      expect(health(item, [waitingPod('CrashLoopBackOff')]).reason).toBe('CrashLoopBackOff');
    });

    it('is judged by its conditions when its pods cannot be read', () => {
      const condition = (reason: string) => ({
        conditions: [{ type: 'Progressing', status: 'True', reason }],
      });
      // An old deployment that gets a new version.
      expect(health(deployment(1, condition('ReplicaSetUpdated')))).toMatchObject({
        category: 'transitional',
      });
      // It had reached its replicas once, and now none is ready.
      expect(health(deployment(1, condition('NewReplicaSetAvailable')))).toMatchObject({
        category: 'failed',
      });
      expect(health(deployment(2, { ...settled(2), readyReplicas: 1 }))).toMatchObject({
        category: 'degraded',
      });
    });

    it('is ending while it is deleted', () => {
      const item = deployment(1, settled(1), { metadata: { deletionTimestamp: FRESH } });
      expect(health(item, [runningPod(true)])).toMatchObject({
        category: 'transitional',
        change: 'ending',
      });
    });
  });

  describe('of a stateful set', () => {
    const statefulSet = (status: any, spec: any = {}) =>
      make(StatefulSet, 'StatefulSet', {
        spec: { replicas: 1, updateStrategy: { type: 'RollingUpdate' }, ...spec },
        status: { observedGeneration: 1, ...status },
      });

    it('is failed when its pod waits too long to be scheduled', () => {
      expect(health(statefulSet({ replicas: 1 }), [unschedulablePod(ago(5))])).toMatchObject({
        category: 'transitional',
        change: 'starting',
      });
      expect(health(statefulSet({ replicas: 1 }), [unschedulablePod(ago(15))])).toMatchObject({
        category: 'failed',
        reason: 'Unschedulable',
      });
    });

    it('is transitional while its pod is replaced', () => {
      const ending = runningPod(false, { deletionTimestamp: FRESH });
      expect(health(statefulSet({ replicas: 1 }), [ending])).toMatchObject({
        category: 'transitional',
      });
    });

    it.each([
      ['OnDelete', { updateStrategy: { type: 'OnDelete' } }],
      [
        'a partition',
        { updateStrategy: { type: 'RollingUpdate', rollingUpdate: { partition: 1 } } },
      ],
    ])('is healthy when %s keeps pods at an older version', (_, spec) => {
      const status = { replicas: 1, readyReplicas: 1, updatedReplicas: 0 };
      expect(health(statefulSet(status, spec), [runningPod(true)])).toMatchObject({
        category: 'healthy',
      });
    });

    it('is healthy when it does not report updated replicas', () => {
      expect(health(statefulSet({ replicas: 1, readyReplicas: 1 }))).toMatchObject({
        category: 'healthy',
      });
    });
  });

  it('uses the number of scheduled pods for a daemon set', () => {
    const daemonSet = (status: any) =>
      make(DaemonSet, 'DaemonSet', { spec: {}, status: { observedGeneration: 1, ...status } });

    expect(
      health(
        daemonSet({ desiredNumberScheduled: 3, numberReady: 3, updatedNumberScheduled: 3 }),
        []
      )
    ).toEqual({ category: 'healthy', ready: 3, total: 3 });
    // No node matches it.
    expect(health(daemonSet({ desiredNumberScheduled: 0, numberReady: 0 }), [])).toMatchObject({
      category: 'healthy',
    });
    expect(
      health(daemonSet({ desiredNumberScheduled: 3, numberReady: 2, updatedNumberScheduled: 3 }), [
        waitingPod('CrashLoopBackOff'),
      ])
    ).toMatchObject({ category: 'degraded', reason: 'CrashLoopBackOff' });
  });

  describe('of a job', () => {
    const job = (conditions: any[] = [], status: any = {}) =>
      make(Job, 'Job', { spec: {}, status: { conditions, ...status } });

    it('is failed with the reason of its condition', () => {
      expect(
        health(job([{ type: 'Failed', status: 'True', reason: 'BackoffLimitExceeded' }]))
      ).toEqual({ category: 'failed', reason: 'BackoffLimitExceeded' });
    });

    it('is running while nothing is wrong', () => {
      expect(health(job([], { active: 1 }), [runningPod(true)])).toEqual({
        category: 'transitional',
        change: 'running',
      });
    });

    it('is failed when its pod cannot start, which the job itself never reports', () => {
      expect(health(job([], { active: 1 }), [waitingPod('ImagePullBackOff')])).toEqual({
        category: 'failed',
        reason: 'ImagePullBackOff',
      });
    });

    it('is still running when an earlier try failed', () => {
      const failedTry = make(Pod, 'Pod', { status: { phase: 'Failed' } });
      expect(health(job([], { active: 1 }), [failedTry, runningPod(true)])).toMatchObject({
        category: 'transitional',
      });
    });
  });

  it('keeps suspended cron jobs apart from problems', () => {
    const cronJob = make(CronJob, 'CronJob', { spec: { suspend: true }, status: {} });
    expect(health(cronJob, [])).toEqual({ category: 'suspended' });
  });

  it('adds the reason and the counts to a leader worker set', () => {
    const item = make(LeaderWorkerSet, 'LeaderWorkerSet', {
      spec: { replicas: 2 },
      status: { readyReplicas: 0, conditions: [{ type: 'Progressing', status: 'True' }] },
    });
    expect(health(item, [waitingPod('ErrImagePull')])).toEqual({
      category: 'failed',
      reason: 'ErrImagePull',
      ready: 0,
      total: 2,
    });
  });

  describe('of a pod', () => {
    it('has the reason of its container', () => {
      expect(health(waitingPod('CrashLoopBackOff'))).toEqual({
        category: 'failed',
        reason: 'CrashLoopBackOff',
      });
    });

    it('is starting at first, and needs attention when it waits too long', () => {
      expect(health(unschedulablePod(ago(5)))).toEqual({
        category: 'transitional',
        change: 'starting',
      });
      expect(health(unschedulablePod(ago(15)))).toEqual({
        category: 'degraded',
        reason: 'Unschedulable',
      });
    });

    it('is starting when it runs but has just been created', () => {
      expect(health(runningPod(false, { creationTimestamp: FRESH }))).toMatchObject({
        category: 'transitional',
        change: 'starting',
      });
      expect(health(runningPod(false))).toEqual({ category: 'degraded', reason: 'NotReady' });
    });

    it('is ending while it is deleted', () => {
      expect(health(runningPod(true, { deletionTimestamp: FRESH }))).toEqual({
        category: 'transitional',
        change: 'ending',
      });
    });
  });
});

describe('createWorkloadIndex', () => {
  const app = make(Deployment, 'Deployment', { metadata: { uid: 'app' } });
  const appReplicaSet = make(ReplicaSet, 'ReplicaSet', {
    metadata: { uid: 'app-rs', ...ownedBy('Deployment', 'app') },
  });
  const appPod = make(Pod, 'Pod', {
    metadata: { uid: 'app-pod', ...ownedBy('ReplicaSet', 'app-rs') },
  });

  it('finds the pods of a workload through what it owns', () => {
    const index = createWorkloadIndex([app, appReplicaSet, appPod]);

    expect(index.getPods(app)).toEqual([appPod]);
    expect(index.getPods(appReplicaSet)).toEqual([appPod]);
  });

  it('tells which workloads are already shown by their owner', () => {
    const index = createWorkloadIndex([app, appReplicaSet, appPod]);

    expect(index.hasListedOwner(appReplicaSet)).toBe(true);
    expect(index.hasListedOwner(app)).toBe(false);
  });

  it('keeps a workload whose owner is not in the lists, so that no problem is hidden', () => {
    expect(createWorkloadIndex([appReplicaSet, appPod]).hasListedOwner(appReplicaSet)).toBe(false);
  });

  it('does not count a pod as the owner that shows a workload', () => {
    const leader = make(Pod, 'Pod', { metadata: { uid: 'leader' } });
    const workers = make(StatefulSet, 'StatefulSet', {
      metadata: { uid: 'workers', ...ownedBy('Pod', 'leader') },
    });
    expect(createWorkloadIndex([leader, workers]).hasListedOwner(workers)).toBe(false);

    const group = make(LeaderWorkerSet, 'LeaderWorkerSet', { metadata: { uid: 'group' } });
    const ownedLeader = make(Pod, 'Pod', {
      metadata: { uid: 'leader', ...ownedBy('LeaderWorkerSet', 'group') },
    });
    expect(createWorkloadIndex([group, ownedLeader, workers]).hasListedOwner(workers)).toBe(true);
  });

  it('does not mix up clusters that share an id', () => {
    const elsewhere = make(Pod, 'Pod', {
      metadata: { uid: 'x', ...ownedBy('ReplicaSet', 'app-rs') },
      cluster: 'other',
    });
    expect(createWorkloadIndex([app, appReplicaSet, elsewhere]).getPods(app)).toEqual([]);
  });

  it('survives owners that point at each other', () => {
    const a = make(ReplicaSet, 'ReplicaSet', { metadata: { uid: 'a', ...ownedBy('X', 'b') } });
    const b = make(ReplicaSet, 'ReplicaSet', { metadata: { uid: 'b', ...ownedBy('X', 'a') } });
    const index = createWorkloadIndex([a, b]);
    expect(index.getPods(a)).toEqual([]);
    expect(index.hasListedOwner(a)).toBe(true);
  });
});
