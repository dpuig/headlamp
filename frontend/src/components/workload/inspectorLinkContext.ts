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

import React from 'react';
import type { KubeObject } from '../../lib/k8s/KubeObject';

export interface KubeObjectLinkContextValue {
  /** Called on a plain left click instead of opening Headlamp's details drawer. */
  onSelect: (item: KubeObject) => void;
  /** Key of the currently inspected item, used to set aria-current="true". */
  selectedUid?: string;
  /** Optional predicate to limit which KubeObject links are handled by the context. */
  canInspect?: (item: KubeObject) => boolean;
  /** Registers rendered KubeObject links by key so the surrounding frame can navigate rows. */
  registerLink?: (uid: string, item: KubeObject) => () => void;
}

export const KubeObjectLinkContext = React.createContext<KubeObjectLinkContextValue | null>(null);

export function getKubeObjectLinkKey(item: KubeObject): string {
  // The same metadata.uid can exist in two clusters (for example after a backup restore),
  // so qualify both UID and missing-UID fallback keys by cluster.
  const cluster = item.cluster || '';
  const uid = item.metadata?.uid;
  if (uid) {
    return `${encodeURIComponent(cluster)}/uid/${encodeURIComponent(uid)}`;
  }
  return `${encodeURIComponent(cluster)}/${encodeURIComponent(item.kind)}/${encodeURIComponent(
    item.metadata?.namespace ?? ''
  )}/${encodeURIComponent(item.metadata?.name ?? '')}`;
}
