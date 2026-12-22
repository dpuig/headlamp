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

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import Deployment from '../../../lib/k8s/deployment';
import { clusterAction } from '../../../redux/clusterActionSlice';
import { RollbackButton } from './RollbackButton';

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string) => key.split('|')[1] || key,
  }),
}));

vi.mock('../../../redux/clusterActionSlice', async importOriginal => {
  const actual = await importOriginal<typeof import('../../../redux/clusterActionSlice')>();
  return {
    ...actual,
    clusterAction: vi.fn((cb: any, opts: any) => ({ type: 'MOCK_CLUSTER_ACTION', cb, opts })),
  };
});

vi.mock('./RollbackDialog', () => ({
  default: ({ open, onConfirm }: { open: boolean; onConfirm: (rev?: number) => void }) =>
    open ? (
      <div role="dialog">
        <button type="button" data-testid="rollback-confirm" onClick={() => onConfirm(1)}>
          Confirm Rollback
        </button>
      </div>
    ) : null,
}));

const { MockKubeObject } = vi.hoisted(() => {
  class MockKubeObject {
    jsonData: any;
    static kind = '';
    constructor(data: any) {
      this.jsonData = data;
    }
    get kind() {
      return this.jsonData?.kind;
    }
    static isClassOf(maybeInstance: any) {
      return maybeInstance?.kind === this.kind;
    }
    _class() {
      return this.constructor as any;
    }
    get metadata() {
      return this.jsonData?.metadata;
    }
    getName() {
      return this.jsonData?.metadata?.name ?? '';
    }
    get cluster() {
      return '';
    }
    getDetailsLink() {
      return '/c/prod-eu/deployments/shop/api';
    }
    getRevisionHistory = vi.fn(async () => []);
    rollback = vi.fn(async () => ({ success: true, message: 'ok' }));
  }
  return { MockKubeObject };
});

vi.mock('../../../lib/k8s/KubeObject', () => ({ KubeObject: MockKubeObject }));
vi.mock('../../../lib/k8s/deployment', () => ({
  default: class Deployment extends MockKubeObject {
    static kind = 'Deployment';
  },
  __esModule: true,
}));
vi.mock('../../../lib/k8s/daemonSet', () => ({
  default: class DaemonSet extends MockKubeObject {
    static kind = 'DaemonSet';
  },
  __esModule: true,
}));
vi.mock('../../../lib/k8s/statefulSet', () => ({
  default: class StatefulSet extends MockKubeObject {
    static kind = 'StatefulSet';
  },
  __esModule: true,
}));

const mockDispatch = vi.fn();
vi.mock('react-redux', async importOriginal => {
  const actual = await importOriginal<typeof import('react-redux')>();
  return {
    ...actual,
    useDispatch: Object.assign(() => mockDispatch, {
      withTypes: () => () => mockDispatch,
    }),
  };
});

vi.mock('react-router', async importOriginal => {
  const actual = await importOriginal<typeof import('react-router')>();
  return {
    ...actual,
    useLocation: () => ({ pathname: '/c/prod-eu/workloads' }),
  };
});

describe('RollbackButton', () => {
  it('passes startUrl/errorUrl by default and omits them when noRedirect is true', async () => {
    const runRollback = async (noRedirect?: boolean) => {
      vi.mocked(clusterAction).mockClear();
      const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
      const deployment = new Deployment({
        kind: 'Deployment',
        metadata: { name: 'api', namespace: 'shop' },
      } as any);
      deployment.getAuthorization = vi.fn(async () => ({ status: { allowed: true, reason: '' } }));

      const { unmount } = render(
        <QueryClientProvider client={queryClient}>
          <RollbackButton item={deployment} noRedirect={noRedirect} />
        </QueryClientProvider>
      );

      const btn = await screen.findByRole('button', { name: 'Rollback' });
      fireEvent.click(btn);
      fireEvent.click(await screen.findByTestId('rollback-confirm'));

      expect(clusterAction).toHaveBeenCalledTimes(1);
      const opts = vi.mocked(clusterAction).mock.calls[0][1];
      unmount();
      return opts;
    };

    const defaultOpts = await runRollback(undefined);
    expect(defaultOpts?.startUrl).toBe('/c/prod-eu/deployments/shop/api');
    expect(defaultOpts?.errorUrl).toBe('/c/prod-eu/deployments/shop/api');

    const noRedirectOpts = await runRollback(true);
    expect(noRedirectOpts?.startUrl).toBeUndefined();
    expect(noRedirectOpts?.errorUrl).toBeUndefined();
  });
});
