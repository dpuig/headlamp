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

import { renderHook } from '@testing-library/react';
import App from '../../App';
import CRD from '../../lib/k8s/crd';
import { TestContext } from '../../test';
import type { SidebarItemProps } from '../Sidebar';
import { DefaultSidebars } from '../Sidebar/sidebarSlice';
import { useSidebarItems } from '../Sidebar/useSidebarItems';
import {
  buildClusterSections,
  buildSections,
  findSelected,
  getPlacedItemNames,
  Section,
} from './sections';

// The whole app has to load first, because of a circular import.
// eslint-disable-next-line no-unused-vars
const DontDeleteMe = App;

// Turn on every menu entry that depends on the cluster or on the desktop app.
vi.mock('../../lib/k8s/resourceAvailability', async importOriginal => ({
  ...(await importOriginal<object>()),
  useIsResourceServed: () => true,
}));
vi.mock('../../lib/k8s/schedulingApis', async importOriginal => ({
  ...(await importOriginal<object>()),
  useCompositePodGroupClusters: () => ['test'],
  useSchedulingApisEnabled: () => true,
}));
vi.mock('../../lib/k8s/gatewayL4RouteAvailability', async importOriginal => ({
  ...(await importOriginal<object>()),
  useGatewayL4RouteAvailability: () => ({ data: ['TCPRoute', 'UDPRoute'] }),
}));
vi.mock('../../helpers/isElectron', () => ({ isElectron: () => true }));

const t = (key: string) => key.split('|').pop()!;

const entry = (name: string, extra: Partial<SidebarItemProps> = {}): SidebarItemProps => ({
  name,
  label: name,
  ...extra,
});

const itemNames = (sections: Section[]) =>
  sections.flatMap(section => section.parts.flatMap(part => part.items.map(item => item.name)));

const partOf = (sections: Section[], itemName: string) => {
  const { section, part } = findSelected(sections, itemName);
  return section && part ? `${section.name}/${part.name}` : undefined;
};

function getBuiltInItems() {
  const crd = (group: string, kind: string) => ({
    jsonData: { metadata: { name: `${kind}.${group}` }, spec: { group, names: { kind } } },
  });
  const crds = [crd('example.com', 'Widget'), crd('example.com', 'Gadget')];
  vi.spyOn(CRD, 'useList').mockReturnValue(Object.assign([crds, null], { items: crds }) as any);
  return renderHook(() => useSidebarItems(DefaultSidebars.IN_CLUSTER), {
    wrapper: ({ children }) => <TestContext>{children}</TestContext>,
  }).result.current;
}

/** Groups in Headlamp's sidebar that only hold other entries and have no page of their own. */
const PAGELESS_GROUPS = [
  'storage',
  'network',
  'gatewayapi',
  'security',
  'config',
  'devices',
  'scheduling',
];

describe('sections', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe("with Headlamp's own menu", () => {
    it('gives every entry a place, exactly once', () => {
      const items = getBuiltInItems();
      const expected: string[] = [];
      const visit = (item: Omit<SidebarItemProps, 'sidebar'>) => {
        // Home is the "All clusters" link of the rail. Groups have no page.
        if (
          item.name !== 'home' &&
          !item.name.startsWith('group-') &&
          !PAGELESS_GROUPS.includes(item.name)
        ) {
          expected.push(item.name);
        }
        item.subList?.forEach(visit);
      };
      items.forEach(visit);

      // Guards against a menu that failed to load and would make this test pass with nothing in it.
      expect(expected.length).toBeGreaterThan(60);
      expect(itemNames(buildClusterSections(items, t)).sort()).toEqual(expected.sort());
    });

    it('places each entry on purpose, not through the fallback for plugins', () => {
      const placed = getPlacedItemNames(t);
      const unplaced: string[] = [];
      const visit = (item: Omit<SidebarItemProps, 'sidebar'>) => {
        if (
          !item.isCR &&
          item.name !== 'home' &&
          !PAGELESS_GROUPS.includes(item.name) &&
          !placed.has(item.name)
        ) {
          unplaced.push(item.name);
        }
        item.subList?.forEach(visit);
      };
      getBuiltInItems().forEach(visit);

      // A new menu entry landed in Headlamp? Choose its place in sections.ts.
      expect(unplaced).toEqual([]);
    });

    it('has five sections', () => {
      expect(buildClusterSections(getBuiltInItems(), t).map(it => it.name)).toEqual([
        'overview',
        'map',
        'workloads',
        'network',
        'system',
      ]);
    });

    it('puts custom resource kinds with the other custom resources', () => {
      const sections = buildClusterSections(getBuiltInItems(), t);
      expect(partOf(sections, 'Widget.example.com')).toBe('system/customResources');
    });
  });

  describe('with plugin entries', () => {
    const base = [
      entry('workloads', { subList: [entry('Pods')] }),
      entry('storage', { subList: [entry('storageClasses')] }),
    ];

    it('gives a top-level plugin menu its own part in System', () => {
      const flux = entry('flux', {
        label: 'Flux',
        url: '/flux',
        subList: [entry('flux-sources', { url: '/flux/sources' })],
      });
      const sections = buildClusterSections([...base, flux], t);

      expect(partOf(sections, 'flux')).toBe('system/flux');
      expect(partOf(sections, 'flux-sources')).toBe('system/flux');
      expect(findSelected(sections, 'flux').part?.label).toBe('Flux');
    });

    it('keeps a plugin entry next to the menu it was added to', () => {
      const sections = buildClusterSections(
        [
          entry('workloads', { subList: [entry('Pods'), entry('rollouts', { url: '/r' })] }),
          entry('storage', {
            subList: [entry('storageClasses'), entry('snapshots', { url: '/s' })],
          }),
        ],
        t
      );

      expect(partOf(sections, 'rollouts')).toBe('workloads/rollouts');
      expect(partOf(sections, 'snapshots')).toBe('system/storage');
    });

    it('keeps an entry that a plugin nested under a built-in page', () => {
      const pods = entry('Pods', { subList: [entry('pod-costs', { url: '/costs' })] });
      const sections = buildClusterSections([entry('workloads', { subList: [pods] })], t);

      expect(partOf(sections, 'pod-costs')).toBe('workloads/Pods');
    });

    it('leaves out hidden entries and the parts and sections they leave empty', () => {
      const sections = buildClusterSections(
        [
          entry('workloads', { subList: [entry('Pods', { hide: true })] }),
          entry('map', { hide: true }),
        ],
        t
      );

      expect(itemNames(sections)).toEqual(['workloads']);
      expect(sections.map(it => it.name)).toEqual(['workloads']);
    });

    it('skips a menu heading that has no page, but keeps what is under it', () => {
      const heading = entry('tools', {
        entryType: 'subheader',
        subList: [entry('tool-a', { url: '/a' })],
      });
      expect(itemNames(buildClusterSections([heading], t))).toEqual(['tool-a']);
    });
  });

  it('turns any other menu into sections as it is', () => {
    const sections = buildSections([
      entry('home', { url: '/' }),
      entry('settings', {
        url: '/settings/general',
        subList: [
          entry('settingsGeneral', { url: '/settings/general' }),
          entry('plugins', { url: '/settings/plugins' }),
        ],
      }),
    ]);

    expect(sections.map(it => it.name)).toEqual(['home', 'settings']);
    expect(partOf(sections, 'plugins')).toBe('settings/plugins');
    // "settings" opens the same page as "General", so it is not listed twice.
    expect(itemNames(sections)).toEqual(['home', 'settingsGeneral', 'plugins']);
    expect(findSelected(sections, 'settings').section?.name).toBe('settings');
  });

  it('selects nothing for an unknown page', () => {
    expect(findSelected(buildSections([entry('home')]), 'nope')).toEqual({});
    expect(findSelected(buildSections([entry('home')]), null)).toEqual({});
  });
});
