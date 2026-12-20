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

import type { SidebarItemProps } from '../Sidebar';

/** A menu entry that opens a page. */
export type SectionItem = Omit<SidebarItemProps, 'sidebar'>;

/** A tab under a section. It holds one page, or several kinds that belong together. */
export interface SectionPart {
  name: string;
  label: string;
  items: SectionItem[];
}

/** One of the top-level areas of the navigation. */
export interface Section {
  name: string;
  label: string;
  parts: SectionPart[];
}

interface PartDefinition {
  name: string;
  /** Defaults to the label of its first item, so that plugins can still rename entries. */
  label?: string;
  /** Names of the sidebar entries shown here, in this order. */
  items: string[];
  /** Entries that a plugin adds under these sidebar groups are shown in this part too. */
  adopts?: string[];
}

interface SectionDefinition {
  name: string;
  label: string;
  parts: PartDefinition[];
  /** Entries that a plugin adds under these sidebar groups get a part of their own here. */
  adopts?: string[];
}

type Translate = (key: string) => string;

/** A part that holds a single sidebar entry. */
const single = (name: string): PartDefinition => ({ name, items: [name] });

/**
 * Where each entry of Headlamp's in-cluster sidebar goes.
 *
 * A test fails when Headlamp has an entry that is missing here.
 */
function getSectionDefinitions(t: Translate): SectionDefinition[] {
  return [
    {
      name: 'overview',
      label: t('translation|Overview'),
      adopts: ['cluster'],
      parts: [
        { name: 'overview', label: t('translation|Overview'), items: ['cluster'] },
        single('namespaces'),
        single('advancedSearch'),
      ],
    },
    {
      name: 'map',
      label: t('glossary|Map'),
      adopts: ['map'],
      parts: [single('map')],
    },
    {
      name: 'workloads',
      label: t('glossary|Workloads'),
      adopts: ['workloads'],
      parts: [
        { name: 'all', label: t('translation|All'), items: ['workloads'] },
        single('Pods'),
        single('Deployments'),
        single('StatefulSets'),
        single('DaemonSets'),
        single('ReplicaSets'),
        single('Jobs'),
        single('CronJobs'),
        single('JobSets'),
        single('LeaderWorkerSets'),
        {
          name: 'scaling',
          label: t('translation|Scaling'),
          items: ['horizontalPodAutoscalers', 'verticalPodAutoscalers', 'podDisruptionBudgets'],
        },
        {
          name: 'scheduling',
          label: t('translation|Scheduling'),
          items: ['podGroups', 'compositePodGroups', 'schedulingWorkloads'],
          adopts: ['scheduling'],
        },
      ],
    },
    {
      name: 'network',
      label: t('glossary|Network'),
      adopts: ['network'],
      parts: [
        single('portforwards'),
        {
          name: 'services',
          label: t('glossary|Services'),
          items: ['services', 'endpoints', 'endpointslices'],
        },
        {
          name: 'ingress',
          label: t('glossary|Ingresses'),
          items: ['ingresses', 'ingressclasses'],
        },
        {
          name: 'gateways',
          label: t('glossary|Gateways'),
          items: [
            'gateways',
            'gatewayclasses',
            'httproutes',
            'grpcroutes',
            'tcproutes',
            'udproutes',
            'referencegrants',
            'backendtlspolicies',
            'backendtrafficpolicies',
          ],
          adopts: ['gatewayapi'],
        },
        single('NetworkPolicies'),
      ],
    },
    {
      name: 'system',
      label: t('translation|System'),
      parts: [
        single('nodes'),
        {
          name: 'config',
          label: t('translation|Config & Secrets'),
          items: ['configMaps', 'secrets'],
          adopts: ['config'],
        },
        {
          name: 'storage',
          label: t('glossary|Storage'),
          items: [
            'persistentVolumeClaims',
            'persistentVolumes',
            'storageClasses',
            'volumeAttributesClasses',
          ],
          adopts: ['storage'],
        },
        {
          name: 'access',
          label: t('translation|Access'),
          items: [
            'serviceAccounts',
            'roles',
            'roleBindings',
            'certificateSigningRequests',
            'clusterTrustBundles',
          ],
          adopts: ['security'],
        },
        {
          name: 'limits',
          label: t('translation|Limits'),
          items: ['resourceQuotas', 'limitRanges', 'priorityClasses', 'runtimeClasses', 'leases'],
        },
        {
          name: 'admission',
          label: t('translation|Admission'),
          items: [
            'mutatingWebhookConfigurations',
            'validatingWebhookConfigurations',
            'mutatingAdmissionPolicies',
            'mutatingAdmissionPolicyBindings',
          ],
        },
        {
          name: 'devices',
          label: t('translation|Devices'),
          items: [
            'deviceClasses',
            'resourceClaims',
            'resourceClaimTemplates',
            'resourceSlices',
            'poolAvailability',
          ],
          adopts: ['devices'],
        },
        {
          name: 'customResources',
          label: t('glossary|Custom Resources'),
          items: ['crds', 'crs'],
          adopts: ['crds'],
        },
      ],
    },
  ];
}

/** Names of the sidebar entries that have a chosen place in the sections. */
export function getPlacedItemNames(t: Translate): Set<string> {
  return new Set(
    getSectionDefinitions(t).flatMap(section => section.parts.flatMap(part => part.items))
  );
}

/** Whether the entry opens a page, rather than only grouping other entries. */
const hasPage = (item: SectionItem) =>
  item.entryType !== 'subheader' && (!!item.url || !item.subList?.length);

/** The entry and everything under it that opens a page. Hidden entries hide what is under them. */
function listPages(item: SectionItem): SectionItem[] {
  if (item.hide) {
    return [];
  }
  return [...(hasPage(item) ? [item] : []), ...(item.subList ?? []).flatMap(listPages)];
}

/**
 * Groups the in-cluster sidebar entries into sections.
 *
 * Entries from plugins are never dropped: one that was added to a built-in group stays with that
 * group, and a menu of its own becomes a part of the System section.
 *
 * @param sidebarItems - The in-cluster sidebar, as returned by `useSidebarItems`.
 * @param t - Translates the labels of sections and parts.
 */
export function buildClusterSections(sidebarItems: SectionItem[], t: Translate): Section[] {
  const definitions = getSectionDefinitions(t);
  const sections: Section[] = definitions.map(({ name, label, parts }) => ({
    name,
    label,
    parts: parts.map(part => ({ name: part.name, label: part.label ?? '', items: [] })),
  }));
  const system = sections.find(section => section.name === 'system')!;

  const placements = new Map<string, { part: SectionPart; order: number }>();
  const adopters = new Map<string, { section: Section; part?: SectionPart }>();
  definitions.forEach((definition, i) => {
    definition.adopts?.forEach(group => adopters.set(group, { section: sections[i] }));
    definition.parts.forEach((partDefinition, j) => {
      const part = sections[i].parts[j];
      partDefinition.items.forEach((name, order) => placements.set(name, { part, order }));
      partDefinition.adopts?.forEach(group => adopters.set(group, { section: sections[i], part }));
    });
  });

  const addOwnPart = (section: Section, item: SectionItem) => {
    section.parts.push({ name: item.name, label: item.label, items: listPages(item) });
  };

  /** Places an entry, and what is under it, by name or else with the group it was added to. */
  const place = (item: SectionItem, group?: string) => {
    if (item.hide || (item.name === 'home' && !group)) {
      // Home is the "All clusters" link of the rail.
      return;
    }

    const part = placements.get(item.name)?.part;
    if (part) {
      part.items.push(item);
      const isGroup = adopters.has(item.name);
      item.subList?.forEach(child =>
        isGroup ? place(child, item.name) : part.items.push(...listPages(child))
      );
      return;
    }

    if (!group && adopters.has(item.name)) {
      item.subList?.forEach(child => place(child, item.name));
      return;
    }

    const adopter = group ? adopters.get(group) : undefined;
    if (adopter?.part) {
      adopter.part.items.push(...listPages(item));
    } else {
      addOwnPart(adopter?.section ?? system, item);
    }
  };
  sidebarItems.forEach(item => place(item));

  const orderOf = (item: SectionItem) => placements.get(item.name)?.order ?? Infinity;
  return withoutEmpty(
    sections.map(section => ({
      ...section,
      parts: section.parts.map(part => {
        // Stable: entries without a chosen place keep their order, after the others.
        const items = [...part.items].sort((a, b) =>
          orderOf(a) === orderOf(b) ? 0 : orderOf(a) - orderOf(b)
        );
        return { ...part, items, label: part.label || items[0]?.label || part.name };
      }),
    }))
  );
}

/**
 * Turns any other sidebar, such as the home one or one that a plugin adds, into sections: one for
 * each top-level entry, with a part for each entry under it.
 */
export function buildSections(sidebarItems: SectionItem[]): Section[] {
  return withoutEmpty(
    sidebarItems
      .filter(item => !item.hide)
      .map(item => {
        const children = item.subList ?? [];
        const opensFirstChild = children.some(child => !!item.url && child.url === item.url);
        return {
          name: item.name,
          label: item.label,
          parts: [
            ...(hasPage(item) && !opensFirstChild ? [{ ...item, subList: [] }] : []),
            ...children,
          ].map(child => ({ name: child.name, label: child.label, items: listPages(child) })),
        };
      })
  );
}

function withoutEmpty(sections: Section[]): Section[] {
  return sections
    .map(section => ({ ...section, parts: section.parts.filter(part => part.items.length > 0) }))
    .filter(section => section.parts.length > 0);
}

/** Finds the section, part and item of the selected sidebar entry. */
export function findSelected(
  sections: Section[],
  selectedName: string | null | undefined
): { section?: Section; part?: SectionPart; item?: SectionItem } {
  if (!selectedName) {
    return {};
  }
  for (const section of sections) {
    for (const part of section.parts) {
      const item = part.items.find(it => it.name === selectedName);
      if (item) {
        return { section, part, item };
      }
    }
  }
  const section = sections.find(it => it.name === selectedName);
  return section ? { section } : {};
}
