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
import { Meta, StoryFn } from '@storybook/react';
import { http, HttpResponse } from 'msw';
import Deployment from '../../lib/k8s/deployment';
import Pod from '../../lib/k8s/pod';
import { TestContext } from '../../test';
import WorkloadInspector, { type WorkloadInspectorProps } from './WorkloadInspector';

const OLD = '2025-05-20T09:00:00Z';

const failingDep = new Deployment(
  {
    kind: 'Deployment',
    metadata: {
      name: 'crasher',
      namespace: 'data',
      uid: 'dep-crasher',
      generation: 1,
      creationTimestamp: OLD,
    },
    spec: { replicas: 1, selector: { matchLabels: { app: 'crasher' } } },
    status: { observedGeneration: 1, replicas: 1, updatedReplicas: 1, readyReplicas: 0 },
  } as any,
  'prod-eu'
);

const failingPod = new Pod(
  {
    kind: 'Pod',
    metadata: {
      name: 'crasher-7c9d4b6f8-x2k9m',
      namespace: 'data',
      uid: 'pod-crasher',
      creationTimestamp: OLD,
    },
    spec: { nodeName: 'worker-02', containers: [{ name: 'app' }] },
    status: {
      phase: 'Running',
      containerStatuses: [
        {
          name: 'app',
          ready: false,
          restartCount: 5,
          state: { waiting: { reason: 'CrashLoopBackOff' } },
        },
      ],
    },
  } as any,
  'prod-eu'
);

const startingDep = new Deployment(
  {
    kind: 'Deployment',
    metadata: {
      name: 'checkout-worker',
      namespace: 'shop',
      uid: 'dep-starting',
      generation: 1,
      creationTimestamp: OLD,
    },
    spec: { replicas: 2, selector: { matchLabels: { app: 'checkout-worker' } } },
    status: { observedGeneration: 1, replicas: 2, updatedReplicas: 2, readyReplicas: 0 },
  } as any,
  'prod-eu'
);

const healthyDep = new Deployment(
  {
    kind: 'Deployment',
    metadata: {
      name: 'web',
      namespace: 'shop',
      uid: 'dep-web',
      generation: 1,
      creationTimestamp: OLD,
    },
    spec: { replicas: 4, selector: { matchLabels: { app: 'web' } } },
    status: { observedGeneration: 1, replicas: 4, updatedReplicas: 4, readyReplicas: 4 },
  } as any,
  'prod-eu'
);

export default {
  title: 'workload/WorkloadInspector',
  component: WorkloadInspector,
  parameters: {
    msw: {
      handlers: {
        story: [
          http.get('*/api/v1/namespaces/:namespace/pods', () =>
            HttpResponse.json({ kind: 'PodList', items: [failingPod.jsonData], metadata: {} })
          ),
          http.get('*/api/v1/namespaces/:namespace/pods/:name/log', () =>
            HttpResponse.text('2025-05-20T09:00:00Z FATAL cgroup OOMKilled (exit 137)\n')
          ),
          http.get('*/api/v1/namespaces/:namespace/events', () =>
            HttpResponse.json({ kind: 'EventList', items: [], metadata: {} })
          ),
          http.get('*/apis/apps/v1/namespaces/:namespace/deployments/:name', () =>
            HttpResponse.json(healthyDep.jsonData)
          ),
          http.get('*/apis/apps/v1/namespaces/:namespace/replicasets', () =>
            HttpResponse.json({ kind: 'ReplicaSetList', items: [], metadata: {} })
          ),
          http.get('*/apis/metrics.k8s.io/v1beta1/namespaces/:namespace/pods', () =>
            HttpResponse.json({ kind: 'PodMetricsList', items: [], metadata: {} })
          ),
          http.post('*/apis/authorization.k8s.io/v1/selfsubjectaccessreviews', () =>
            HttpResponse.json({
              kind: 'SelfSubjectAccessReview',
              status: { allowed: true },
            })
          ),
        ],
      },
    },
  },
  decorators: [
    Story => (
      <TestContext routerMap={{ cluster: 'prod-eu' }} urlPrefix="/c">
        <Box sx={{ width: 448, height: 640, border: '1px solid', borderColor: 'divider' }}>
          <Story />
        </Box>
      </TestContext>
    ),
  ],
} as Meta;

const Template: StoryFn<WorkloadInspectorProps> = args => <WorkloadInspector {...args} />;

export const FailingLogs = Template.bind({});
FailingLogs.args = {
  item: failingDep,
  health: { category: 'failed', ready: 0, total: 1, reason: 'CrashLoopBackOff' },
  pods: [failingPod],
  podsWereRead: true,
  onClose: () => {},
};

export const StartingEvents = Template.bind({});
StartingEvents.args = {
  item: startingDep,
  health: { category: 'transitional', change: 'starting', ready: 0, total: 2 },
  pods: [],
  podsWereRead: true,
  onClose: () => {},
};

export const HealthyDetails = Template.bind({});
HealthyDetails.args = {
  item: healthyDep,
  health: { category: 'healthy', ready: 4, total: 4 },
  pods: [],
  podsWereRead: true,
  onClose: () => {},
};

export const DeletedFromCluster = Template.bind({});
DeletedFromCluster.args = {
  item: failingDep,
  health: { category: 'failed', ready: 0, total: 1, reason: 'CrashLoopBackOff' },
  pods: [failingPod],
  podsWereRead: true,
  isDeleted: true,
  onClose: () => {},
};

export const PodsUnreadable = Template.bind({});
PodsUnreadable.args = {
  item: failingDep,
  health: { category: 'failed', ready: 0, total: 1 },
  pods: undefined,
  podsWereRead: false,
  onClose: () => {},
};

export const ViewOnly = Template.bind({});
ViewOnly.args = {
  item: healthyDep,
  health: { category: 'healthy', ready: 4, total: 4 },
  pods: [],
  podsWereRead: true,
  onClose: () => {},
};
ViewOnly.parameters = {
  msw: {
    handlers: {
      story: [
        http.get('*/api/v1/namespaces/:namespace/pods', () =>
          HttpResponse.json({ kind: 'PodList', items: [], metadata: {} })
        ),
        http.get('*/api/v1/namespaces/:namespace/events', () =>
          HttpResponse.json({ kind: 'EventList', items: [], metadata: {} })
        ),
        http.get('*/apis/apps/v1/namespaces/:namespace/deployments/:name', () =>
          HttpResponse.json(healthyDep.jsonData)
        ),
        http.get('*/apis/apps/v1/namespaces/:namespace/replicasets', () =>
          HttpResponse.json({ kind: 'ReplicaSetList', items: [], metadata: {} })
        ),
        http.get('*/apis/metrics.k8s.io/v1beta1/namespaces/:namespace/pods', () =>
          HttpResponse.json({ kind: 'PodMetricsList', items: [], metadata: {} })
        ),
        http.post('*/apis/authorization.k8s.io/v1/selfsubjectaccessreviews', () =>
          HttpResponse.json({
            kind: 'SelfSubjectAccessReview',
            status: { allowed: false, reason: 'RBAC denied' },
          })
        ),
      ],
    },
  },
};
