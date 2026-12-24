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
import { TestContext } from '../../test';
import Link from '../common/Link';
import { getWorkloadKey, InspectorFrame, type InspectorFrameProps } from './InspectorFrame';

const OLD = '2025-05-20T09:00:00Z';

const webDep = new Deployment(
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
  title: 'workload/InspectorFrame',
  component: InspectorFrame,
  parameters: {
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
            HttpResponse.json(webDep.jsonData)
          ),
          http.get('*/apis/apps/v1/namespaces/:namespace/replicasets', () =>
            HttpResponse.json({ kind: 'ReplicaSetList', items: [], metadata: {} })
          ),
          http.get('*/apis/metrics.k8s.io/v1beta1/namespaces/:namespace/pods', () =>
            HttpResponse.json({ kind: 'PodMetricsList', items: [], metadata: {} })
          ),
          http.post('*/apis/authorization.k8s.io/v1/selfsubjectaccessreviews', () =>
            HttpResponse.json({ kind: 'SelfSubjectAccessReview', status: { allowed: true } })
          ),
        ],
      },
    },
  },
  decorators: [
    Story => (
      <TestContext routerMap={{ cluster: 'prod-eu' }} urlPrefix="/c">
        <Box sx={{ width: '100%', height: 640 }}>
          <Story />
        </Box>
      </TestContext>
    ),
  ],
} as Meta;

const Template: StoryFn<InspectorFrameProps> = args => (
  <InspectorFrame {...args}>
    <table>
      <tbody>
        <tr>
          <td>
            <Link kubeObject={webDep} />
          </td>
        </tr>
      </tbody>
    </table>
  </InspectorFrame>
);

export const Open = Template.bind({});
Open.args = {
  selected: {
    uid: getWorkloadKey(webDep),
    item: webDep,
    health: { category: 'healthy', ready: 4, total: 4 },
    pods: [],
    podsWereRead: true,
    isDeleted: false,
  },
  onSelectItem: () => {},
  onClose: () => {},
};
