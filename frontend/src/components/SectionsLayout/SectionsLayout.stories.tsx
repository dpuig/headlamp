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
import { configureStore } from '@reduxjs/toolkit';
import { Meta, StoryFn } from '@storybook/react';
import { http, HttpResponse } from 'msw';
import { useMemo } from 'react';
import { setConfig } from '../../redux/configSlice';
import reducers from '../../redux/reducers/reducers';
import { API_BASE, TestContext } from '../../test';
import { DefaultSidebars, setSidebarSelected } from '../Sidebar/sidebarSlice';
import ClusterRail from './ClusterRail';
import SectionNav from './SectionNav';
import SectionTabs from './SectionTabs';
import { type TabStatusMap, TabStatusProvider } from './TabStatus';

interface FrameProps {
  /** Name of the sidebar entry of the current page. */
  item: string;
  sidebar: DefaultSidebars;
  tabStatus?: TabStatusMap;
}

function Frame({ item, sidebar, tabStatus }: FrameProps) {
  const store = useMemo(() => {
    const store = configureStore({ reducer: reducers });
    const cluster = (name: string) => ({ name, auth_type: '', meta_data: {} });
    store.dispatch(
      setConfig({ clusters: { 'prod-eu': cluster('prod-eu'), staging: cluster('staging') } })
    );
    store.dispatch(setSidebarSelected({ item, sidebar }));
    return store;
  }, [item, sidebar]);

  return (
    <TestContext
      store={store}
      {...(sidebar === DefaultSidebars.IN_CLUSTER
        ? { routerMap: { cluster: 'prod-eu' }, urlPrefix: '/c' }
        : {})}
    >
      <Box sx={{ display: 'flex', height: '600px' }}>
        <ClusterRail />
        <Box sx={{ flexGrow: 1, minWidth: 0 }}>
          <Box sx={{ px: 3 }}>
            <SectionNav />
          </Box>
          {tabStatus ? (
            <TabStatusProvider initialStatus={tabStatus}>
              <SectionTabs />
            </TabStatusProvider>
          ) : (
            <SectionTabs />
          )}
        </Box>
      </Box>
    </TestContext>
  );
}

export default {
  title: 'SectionsLayout',
  component: Frame,
  parameters: {
    msw: {
      handlers: {
        story: [
          http.get(`${API_BASE}/clusters/:cluster/version`, () =>
            HttpResponse.json({ gitVersion: 'v1.35.0' })
          ),
          http.get(`${API_BASE}/clusters/:cluster/*`, () =>
            HttpResponse.json({ kind: 'List', items: [], metadata: {} })
          ),
        ],
      },
    },
  },
} as Meta<typeof Frame>;

const Template: StoryFn<FrameProps> = args => <Frame {...args} />;

export const Workloads = Template.bind({});
Workloads.args = { item: 'Pods', sidebar: DefaultSidebars.IN_CLUSTER };

export const PartWithSeveralKinds = Template.bind({});
PartWithSeveralKinds.args = { item: 'storageClasses', sidebar: DefaultSidebars.IN_CLUSTER };

export const AllClusters = Template.bind({});
AllClusters.args = { item: 'home', sidebar: DefaultSidebars.HOME };

export const WorkloadsWithCounts = Template.bind({});
WorkloadsWithCounts.args = {
  item: 'workloads',
  sidebar: DefaultSidebars.IN_CLUSTER,
  tabStatus: {
    workloads: { total: 12, failed: 2, degraded: 1 },
    Pods: { total: 24, failed: 2 },
    Deployments: { total: 6, failed: 1, degraded: 1 },
    StatefulSets: { total: 2, degraded: 1 },
    DaemonSets: { unavailable: true },
    Jobs: { total: 4 },
  },
};
