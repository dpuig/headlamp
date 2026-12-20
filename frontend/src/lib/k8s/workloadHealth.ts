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

import type { KubeCondition } from './cluster';
import { isConditionTrue } from './conditions';
import type Pod from './pod';
import type { Workload, WorkloadHealthCategory } from './Workload';

/** What a workload that is neither working nor failing is doing. */
export type WorkloadChange = 'starting' | 'updating' | 'ending' | 'running';

/** The health of a workload, in a form that a list can show. */
export interface WorkloadHealth {
  category: WorkloadHealthCategory;
  /**
   * Why it is failed or degraded, as Kubernetes calls it (for example `CrashLoopBackOff`). Missing
   * when the cluster gives no reason.
   */
  reason?: string;
  /** What is going on, when it is transitional. `running` is a job at work. */
  change?: WorkloadChange;
  /** Ready and wanted replicas, for the kinds that have them. */
  ready?: number;
  total?: number;
}

/**
 * How long something may take to start before it counts as a problem. Kubernetes gives a deployment
 * the same time by default (`progressDeadlineSeconds`), and the other kinds none at all.
 */
const START_LIMIT_MS = 10 * 60 * 1000;

const isRecent = (item: Workload, now: number) =>
  now - new Date(item.metadata.creationTimestamp).getTime() < START_LIMIT_MS;

const findCondition = (item: Workload, type: string) =>
  (item.status?.conditions as KubeCondition[] | undefined)?.find(it => it.type === type);

function getPodHealth(pod: Pod, now: number): WorkloadHealth {
  const category = pod.getHealth();
  if (category === 'healthy') {
    return { category };
  }
  if (category === 'failed') {
    return { category, reason: pod.getDetailedStatus().reason };
  }
  if (pod.metadata.deletionTimestamp) {
    return { category: 'transitional', change: 'ending' };
  }
  if (isRecent(pod, now)) {
    return { category: 'transitional', change: 'starting' };
  }
  if (category === 'degraded') {
    return { category, reason: 'NotReady' };
  }
  const scheduled = findCondition(pod, 'PodScheduled');
  const notScheduledReason = scheduled?.status === 'False' ? scheduled.reason : undefined;
  return { category: 'degraded', reason: notScheduledReason || pod.getDetailedStatus().reason };
}

/** Ready and wanted replicas, or undefined for the kinds that do not have them. */
function getReplicas(item: Workload): { ready: number; total: number } | undefined {
  const { spec, status } = item as { spec?: any; status?: any };
  switch (item.kind) {
    case 'Deployment':
    case 'ReplicaSet':
    case 'StatefulSet':
    case 'LeaderWorkerSet':
      return { ready: status?.readyReplicas ?? 0, total: spec?.replicas ?? 1 };
    case 'DaemonSet':
      return { ready: status?.numberReady ?? 0, total: status?.desiredNumberScheduled ?? 0 };
    default:
      return undefined;
  }
}

/** Whether some replicas still have to change to the latest version. */
function isUpdating(item: Workload, total: number): boolean {
  const { spec, status, metadata } = item as { spec?: any; status?: any; metadata: any };
  if (status?.observedGeneration !== undefined && status.observedGeneration < metadata.generation) {
    return true;
  }
  switch (item.kind) {
    case 'Deployment': {
      const updated = status?.updatedReplicas ?? 0;
      // More replicas than updated ones: some of the old version are still there.
      return !spec?.paused && (updated < total || (status?.replicas ?? 0) > updated);
    }
    case 'StatefulSet':
      // With these settings, pods stay at an older version on purpose.
      if (spec?.updateStrategy?.type === 'OnDelete') return false;
      if (spec?.updateStrategy?.rollingUpdate?.partition) return false;
      return status?.updatedReplicas !== undefined && status.updatedReplicas < total;
    case 'DaemonSet':
      if (spec?.updateStrategy?.type === 'OnDelete') return false;
      return status?.updatedNumberScheduled !== undefined && status.updatedNumberScheduled < total;
    default:
      return false;
  }
}

/** The reason that the workload itself gives for not getting its pods. */
function getReportedProblem(item: Workload): string | undefined {
  const progressing = findCondition(item, 'Progressing');
  if (progressing?.status === 'False') {
    return progressing.reason || 'NotProgressing';
  }
  const replicaFailure = findCondition(item, 'ReplicaFailure');
  if (replicaFailure?.status === 'True') {
    return replicaFailure.reason || 'ReplicaFailure';
  }
  return undefined;
}

/** Health of the kinds that keep a number of pods ready. */
function getReplicaHealth(
  item: Workload,
  { ready, total }: { ready: number; total: number },
  pods: Pod[] | undefined,
  now: number
): WorkloadHealth {
  if (total === 0) {
    return { category: 'healthy' };
  }

  const updating = isUpdating(item, total);
  const enough = ready >= total;
  if (enough && !updating) {
    // Pods that failed earlier can stay around for a long time, and do not matter any more.
    return { category: 'healthy' };
  }

  // A pod that has ended, for example after an eviction, has been replaced by another one.
  const hasEnded = (pod: Pod) => pod.status?.phase === 'Failed';
  const podHealths = (pods ?? []).filter(pod => !hasEnded(pod)).map(pod => getPodHealth(pod, now));
  const problem =
    podHealths.find(it => it.category === 'failed') ??
    podHealths.find(it => it.category === 'degraded');
  const reason = problem?.reason ?? getReportedProblem(item);
  if (problem || reason) {
    return { category: ready === 0 ? 'failed' : 'degraded', reason };
  }

  if (enough) {
    return { category: 'transitional', change: 'updating' };
  }

  const progressing = findCondition(item, 'Progressing');
  const isChanging =
    podHealths.some(it => it.category === 'transitional') ||
    isRecent(item, now) ||
    // This reason stays after everything was ready once, so it says nothing about now.
    (progressing?.status === 'True' && progressing.reason !== 'NewReplicaSetAvailable');
  if (isChanging) {
    return { category: 'transitional', change: 'starting' };
  }
  return {
    category: ready === 0 ? 'failed' : 'degraded',
    reason: pods?.find(hasEnded)?.getDetailedStatus().reason,
  };
}

/** Health of the kinds that classify themselves: jobs, cron jobs, job sets, leader worker sets. */
function getReportedHealth(
  item: Workload & { getHealth(): WorkloadHealthCategory },
  ready: number | undefined,
  pods: Pod[] | undefined
): WorkloadHealth {
  const category = item.getHealth();
  if (category === 'healthy' || category === 'suspended') {
    return { category };
  }

  // A pod that cannot start keeps a job active forever. One that has ended was an earlier try, and
  // the job may still succeed.
  const failingPod = pods?.find(
    pod => pod.status?.phase !== 'Failed' && pod.getHealth() === 'failed'
  );
  const reason = failingPod?.getDetailedStatus().reason;

  if (category === 'transitional') {
    if (failingPod) {
      return { category: ready ? 'degraded' : 'failed', reason };
    }
    if (item.kind !== 'LeaderWorkerSet') {
      return { category, change: 'running' };
    }
    const isUpdate = isConditionTrue(item.status?.conditions, 'UpdateInProgress');
    return { category, change: isUpdate ? 'updating' : 'starting' };
  }

  const failed = findCondition(item, 'Failed');
  return {
    category,
    reason: (failed?.status === 'True' ? failed.reason : undefined) || reason || undefined,
  };
}

/**
 * Tells whether a workload works, needs attention, or is only on its way.
 *
 * The number of ready replicas is not enough for that: none is ready right after a deployment is
 * created, and all can be ready while its new version fails to start. So this also looks at the pods
 * and at their age.
 *
 * @param item - The workload.
 * @param options.pods - The pods that belong to it, see {@link createWorkloadIndex}. Leave it out when
 * they could not be read: the answer then relies on what the workload reports, and is less precise.
 * @param options.now - The current time in milliseconds.
 */
export function getWorkloadHealth(
  item: Workload,
  { pods, now = Date.now() }: { pods?: Pod[]; now?: number } = {}
): WorkloadHealth {
  if (item.kind === 'Pod') {
    return withoutEmpty(getPodHealth(item as Pod, now));
  }

  const replicas = getReplicas(item);
  if (item.metadata.deletionTimestamp) {
    return { category: 'transitional', change: 'ending', ...replicas };
  }
  const health =
    'getHealth' in item
      ? getReportedHealth(item, replicas?.ready, pods)
      : getReplicaHealth(item, replicas ?? { ready: 0, total: 0 }, pods, now);
  return withoutEmpty({ ...health, ...replicas });
}

/** Leaves out a reason that is not known, instead of carrying it as undefined. */
function withoutEmpty({ reason, ...health }: WorkloadHealth): WorkloadHealth {
  return reason ? { ...health, reason } : health;
}

/** Answers which workloads belong together. */
export interface WorkloadIndex {
  /** The pods of a workload, also those it owns through others, such as a replica set. */
  getPods(item: Workload): Pod[];
  /**
   * Whether a workload belongs to another one in the lists, which shows its problems already. It is
   * false when the owner is missing, for example because its list could not be read.
   */
  hasListedOwner(item: Workload): boolean;
}

/**
 * Connects workloads with their owners.
 *
 * @param workloads - All workloads that were read, of every kind, with the pods.
 */
export function createWorkloadIndex(workloads: Workload[]): WorkloadIndex {
  // The same id can exist in two clusters, for example after a restore from a backup.
  const keyOf = (cluster: string, uid: string) => `${cluster}\n${uid}`;
  const ownerKeys = (item: Workload) =>
    (item.metadata.ownerReferences ?? []).map(owner => keyOf(item.cluster, owner.uid));

  const byKey = new Map<string, Workload>();
  const owned = new Map<string, Workload[]>();
  workloads.forEach(item => {
    byKey.set(keyOf(item.cluster, item.metadata.uid), item);
    ownerKeys(item).forEach(key => {
      const items = owned.get(key);
      if (items) {
        items.push(item);
      } else {
        owned.set(key, [item]);
      }
    });
  });

  /** Everything that can be reached from a key, without the start, and safe against cycles. */
  function collect(start: string, next: (key: string) => string[]): Workload[] {
    const seen = new Set([start]);
    const found: Workload[] = [];
    const queue = next(start);
    for (let key = queue.pop(); key !== undefined; key = queue.pop()) {
      const item = byKey.get(key);
      if (item && !seen.has(key)) {
        seen.add(key);
        found.push(item);
        queue.push(...next(key));
      }
    }
    return found;
  }

  const getKey = (item: Workload) => keyOf(item.cluster, item.metadata.uid);

  return {
    getPods: item =>
      collect(getKey(item), key => (owned.get(key) ?? []).map(getKey)).filter(
        (it): it is Pod => it.kind === 'Pod'
      ),
    hasListedOwner: item =>
      collect(getKey(item), key => {
        const current = key === getKey(item) ? item : byKey.get(key);
        return current ? ownerKeys(current) : [];
      }).some(owner => owner.kind !== 'Pod'),
  };
}
