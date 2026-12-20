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

import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { useTypedSelector } from '../../redux/hooks';
import { DefaultSidebars } from '../Sidebar/sidebarSlice';
import { useSidebarItems } from '../Sidebar/useSidebarItems';
import { buildClusterSections, buildSections, findSelected } from './sections';

/**
 * The sections of the current sidebar, and where the current page is in them.
 *
 * There are none on pages without a sidebar, such as the login page.
 */
export function useSections() {
  const { t } = useTranslation(['translation', 'glossary']);
  const { item: selectedName, sidebar } = useTypedSelector(state => state.sidebar.selected);
  const isVisible = useTypedSelector(state => state.sidebar.isVisible);
  const items = useSidebarItems(sidebar ?? undefined);

  return useMemo(() => {
    if (sidebar === null || !isVisible) {
      return { sections: [], selected: {} };
    }
    const sections =
      sidebar === DefaultSidebars.IN_CLUSTER || sidebar === ''
        ? buildClusterSections(items, key => t(key))
        : buildSections(items);
    return { sections, selected: findSelected(sections, selectedName) };
  }, [items, sidebar, isVisible, selectedName, t]);
}
