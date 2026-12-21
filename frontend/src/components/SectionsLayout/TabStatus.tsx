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

import {
  createContext,
  type Dispatch,
  type ReactNode,
  type SetStateAction,
  useContext,
  useEffect,
  useState,
} from 'react';

export interface TabStatusEntry {
  total?: number;
  failed?: number;
  degraded?: number;
  unavailable?: boolean;
}

export type TabStatusMap = Record<string, TabStatusEntry>;

const EMPTY_STATUS: TabStatusMap = {};

const TabStatusValueContext = createContext<TabStatusMap>(EMPTY_STATUS);
const TabStatusSetterContext = createContext<Dispatch<SetStateAction<TabStatusMap>> | null>(null);

function isSameStatusMap(a: TabStatusMap, b: TabStatusMap): boolean {
  const keysA = Object.keys(a);
  const keysB = Object.keys(b);
  if (keysA.length !== keysB.length) return false;
  return keysA.every(key => {
    const ea = a[key];
    const eb = b[key];
    return (
      eb !== undefined &&
      ea.total === eb.total &&
      ea.failed === eb.failed &&
      ea.degraded === eb.degraded &&
      ea.unavailable === eb.unavailable
    );
  });
}

/** Shares per-tab counts and error flags between a page and {@link SectionTabs}. */
export function TabStatusProvider({
  initialStatus = EMPTY_STATUS,
  children,
}: {
  initialStatus?: TabStatusMap;
  children: ReactNode;
}) {
  const [status, setStatus] = useState<TabStatusMap>(initialStatus);
  return (
    <TabStatusSetterContext.Provider value={setStatus}>
      <TabStatusValueContext.Provider value={status}>{children}</TabStatusValueContext.Provider>
    </TabStatusSetterContext.Provider>
  );
}

/** Current status entries keyed by sidebar entry name. */
export function useTabStatus(): TabStatusMap {
  return useContext(TabStatusValueContext);
}

/** Publishes tab statuses while mounted and clears them when the page unmounts. */
export function useSetTabStatus(status: TabStatusMap) {
  const setStatus = useContext(TabStatusSetterContext);

  useEffect(() => {
    if (!setStatus) return;
    setStatus(prev => (isSameStatusMap(prev, status) ? prev : status));
  }, [setStatus, status]);

  useEffect(() => {
    if (!setStatus) return;
    return () => setStatus(EMPTY_STATUS);
  }, [setStatus]);
}
