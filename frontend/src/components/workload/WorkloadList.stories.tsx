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

import Container from '@mui/material/Container';
import { Meta, StoryFn } from '@storybook/react';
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
import { TestContext } from '../../test';
import WorkloadList, { type WorkloadListSource } from './WorkloadList';

const OLD = '2025-05-20T09:00:00Z';

function okList(items: Workload[]): QueryListResponse<any, Workload, ApiError> {
  return {
    data: items,
    items,
    clusterResults: {
      '': {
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
      },
    },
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

function errList(status: number, message: string): QueryListResponse<any, Workload, ApiError> {
  const err = new ApiError(message, { status });
  return {
    data: null,
    items: null,
    clusterResults: {},
    error: err,
    errors: [err],
    isError: true,
    isLoading: false,
    isFetching: false,
    isSuccess: false,
    status: 'error',
    hasCompleteSnapshot: false,
  };
}

function makeObj<T extends Workload>(Class: new (json: any) => T, json: any): T {
  return new Class(json);
}

const failingDep = makeObj(Deployment, {
  kind: 'Deployment',
  metadata: {
    name: 'crasher',
    namespace: 'data',
    uid: 'dep-crasher',
    generation: 1,
    creationTimestamp: OLD,
  },
  spec: { replicas: 1 },
  status: { observedGeneration: 1, replicas: 1, updatedReplicas: 1, readyReplicas: 0 },
});
const failingPod = makeObj(Pod, {
  kind: 'Pod',
  metadata: {
    name: 'crasher-0',
    namespace: 'data',
    uid: 'pod-crasher',
    creationTimestamp: OLD,
    ownerReferences: [
      { apiVersion: 'apps/v1', kind: 'Deployment', name: 'crasher', uid: 'dep-crasher' },
    ],
  },
  status: {
    phase: 'Running',
    containerStatuses: [
      { name: 'app', ready: false, state: { waiting: { reason: 'CrashLoopBackOff' } } },
    ],
  },
});
const healthyDep = makeObj(Deployment, {
  kind: 'Deployment',
  metadata: {
    name: 'web',
    namespace: 'shop',
    uid: 'dep-web',
    generation: 1,
    creationTimestamp: OLD,
  },
  spec: { replicas: 2 },
  status: { observedGeneration: 1, replicas: 2, updatedReplicas: 2, readyReplicas: 2 },
});
const ownedRs = makeObj(ReplicaSet, {
  kind: 'ReplicaSet',
  metadata: {
    name: 'web-7c9d',
    namespace: 'shop',
    uid: 'rs-web',
    creationTimestamp: OLD,
    ownerReferences: [{ apiVersion: 'apps/v1', kind: 'Deployment', name: 'web', uid: 'dep-web' }],
  },
  spec: { replicas: 2 },
  status: { readyReplicas: 2 },
});
const doneJob = makeObj(Job, {
  kind: 'Job',
  metadata: { name: 'migrate-db', namespace: 'data', uid: 'job-mig', creationTimestamp: OLD },
  spec: {},
  status: { succeeded: 1 },
});
const pausedCron = makeObj(CronJob, {
  kind: 'CronJob',
  metadata: { name: 'nightly-export', namespace: 'data', uid: 'cj-exp', creationTimestamp: OLD },
  spec: { schedule: '0 2 * * *', suspend: true },
  status: {},
});

function makeSources(forbidden = false): WorkloadListSource[] {
  return [
    {
      kind: Pod.className,
      tabName: 'Pods',
      label: 'Pods',
      list: forbidden ? errList(403, 'pods is forbidden') : okList([failingPod]),
    },
    {
      kind: Deployment.className,
      tabName: 'Deployments',
      label: 'Deployments',
      list: okList([failingDep, healthyDep]),
    },
    {
      kind: StatefulSet.className,
      tabName: 'StatefulSets',
      label: 'Stateful Sets',
      list: okList([]),
    },
    {
      kind: DaemonSet.className,
      tabName: 'DaemonSets',
      label: 'Daemon Sets',
      list: forbidden ? errList(403, 'daemonsets is forbidden') : okList([]),
    },
    {
      kind: ReplicaSet.className,
      tabName: 'ReplicaSets',
      label: 'Replica Sets',
      list: okList([ownedRs]),
    },
    { kind: Job.className, tabName: 'Jobs', label: 'Jobs', list: okList([doneJob]) },
    {
      kind: CronJob.className,
      tabName: 'CronJobs',
      label: 'Cron Jobs',
      list: okList([pausedCron]),
    },
    {
      kind: JobSet.className,
      tabName: 'JobSets',
      label: 'Job Sets',
      list: errList(404, 'not found'),
      optional: true,
    },
    {
      kind: LeaderWorkerSet.className,
      tabName: 'LeaderWorkerSets',
      label: 'Leader Worker Sets',
      list: errList(404, 'not found'),
      optional: true,
    },
  ];
}

export default {
  title: 'workload/WorkloadList',
  component: WorkloadList,
  decorators: [
    Story => (
      <TestContext>
        <Container maxWidth="xl">
          <Story />
        </Container>
      </TestContext>
    ),
  ],
} as Meta;

const Template: StoryFn<{ forbidden?: boolean }> = ({ forbidden }) => (
  <WorkloadList sources={makeSources(forbidden)} />
);

export const WithFaults = Template.bind({});
WithFaults.args = { forbidden: false };

export const PartialForbidden = Template.bind({});
PartialForbidden.args = { forbidden: true };
