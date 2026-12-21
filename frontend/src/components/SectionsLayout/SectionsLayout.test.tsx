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

import { ThemeProvider } from '@mui/material/styles';
import useMediaQuery from '@mui/material/useMediaQuery';
import { configureStore } from '@reduxjs/toolkit';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useHistory } from 'react-router-dom';
import App from '../../App';
import { createMuiTheme } from '../../lib/themes';
import { DefaultAppBarAction, setAppBarActionsProcessor } from '../../redux/actionButtonsSlice';
import { setConfig } from '../../redux/configSlice';
import { setNamespaceFilter } from '../../redux/filterSlice';
import reducers from '../../redux/reducers/reducers';
import { uiSlice } from '../../redux/uiSlice';
import { TestContext } from '../../test';
import { GlobalSearch } from '../globalSearch/GlobalSearch';
import type { SidebarItemProps } from '../Sidebar';
import {
  DefaultSidebars,
  setSidebarSelected,
  setWhetherSidebarOpen,
} from '../Sidebar/sidebarSlice';
import { useSidebarItems } from '../Sidebar/useSidebarItems';
import ClusterRail from './ClusterRail';
import SectionNav from './SectionNav';
import SectionTabs from './SectionTabs';
import { type TabStatusMap, TabStatusProvider } from './TabStatus';

// The whole app has to load first, because of a circular import.
// eslint-disable-next-line no-unused-vars
const DontDeleteMe = App;

vi.mock('@mui/material/useMediaQuery', () => ({ default: vi.fn(() => false) }));
vi.mock('../Sidebar/useSidebarItems', () => ({ useSidebarItems: vi.fn() }));

const entry = (name: string, extra: Partial<SidebarItemProps> = {}): SidebarItemProps => ({
  name,
  label: name,
  url: `/${name}`,
  ...extra,
});

function renderNavigation(
  items: SidebarItemProps[],
  selected: string | null,
  sidebar: string | null = DefaultSidebars.IN_CLUSTER,
  namespaces: string[] = []
) {
  vi.mocked(useSidebarItems).mockReturnValue(items);
  const store = configureStore({ reducer: reducers });
  store.dispatch(setSidebarSelected({ item: selected, sidebar }));
  store.dispatch(setNamespaceFilter(namespaces));
  return render(
    <TestContext store={store}>
      <ThemeProvider theme={createMuiTheme({ name: 'Test', layout: 'sections' })}>
        <SectionNav />
        <SectionTabs />
      </ThemeProvider>
    </TestContext>
  );
}

const menu = [
  entry('cluster', { subList: [entry('namespaces')] }),
  entry('workloads', { subList: [entry('Pods'), entry('Jobs')] }),
  entry('storage', {
    url: undefined,
    subList: [entry('persistentVolumes'), entry('storageClasses')],
  }),
];

describe('section navigation', () => {
  it('marks the section, the part and the kind of the current page', () => {
    renderNavigation(menu, 'storageClasses');

    const sections = screen.getByRole('navigation', { name: 'Sections' });
    expect(within(sections).getByRole('link', { current: true })).toHaveTextContent('System');

    const tabs = screen.getByRole('navigation', { name: 'System' });
    const kinds = within(tabs).getByRole('list', { name: /Kinds in/ });
    expect(within(kinds).getByRole('link', { current: 'page' })).toHaveTextContent(
      'storageClasses'
    );
  });

  it('opens the first page of a section', () => {
    renderNavigation(menu, 'Pods');
    expect(screen.getByRole('link', { name: 'Workloads' })).toHaveAttribute('href', '/workloads');
    expect(screen.getByRole('link', { name: 'System' })).toHaveAttribute(
      'href',
      '/persistentVolumes'
    );
  });

  it('keeps the selected namespaces', () => {
    renderNavigation(menu, 'Pods', DefaultSidebars.IN_CLUSTER, ['a', 'b']);
    expect(screen.getByRole('link', { name: 'Jobs' })).toHaveAttribute(
      'href',
      '/Jobs?namespace=a+b'
    );
  });

  it('opens a link of a plugin to another site in a new tab', () => {
    renderNavigation(
      [...menu, entry('docs', { url: 'https://example.com/docs' })],
      'storageClasses'
    );
    const link = screen.getByRole('link', { name: 'docs' });
    expect(link).toHaveAttribute('href', 'https://example.com/docs');
    expect(link).toHaveAttribute('target', '_blank');
    expect(link).toHaveAttribute('rel', expect.stringContaining('noopener'));
  });

  it('moves a long list of kinds to a menu, but always shows the current one', async () => {
    const kinds = Array.from({ length: 30 }, (_, i) =>
      entry(`Kind${i}`, { url: undefined, isCR: true })
    );
    renderNavigation([entry('crds', { subList: [entry('crs'), ...kinds] })], 'Kind25');

    const list = screen.getByRole('list', { name: /Kinds in/ });
    expect(within(list).getByRole('link', { current: 'page' })).toHaveTextContent('Kind25');
    expect(within(list).queryByText('Kind20')).not.toBeInTheDocument();

    await userEvent.click(within(list).getByRole('button'));
    expect(screen.getByRole('menuitem', { name: 'Kind20' })).toBeInTheDocument();
    expect(screen.queryByRole('menuitem', { name: 'Kind25' })).not.toBeInTheDocument();
    // 32 entries: crds, crs and 30 kinds. 10 are shown, and the current one.
    expect(screen.getAllByRole('menuitem')).toHaveLength(21);
  });

  it('shows nothing on a page without navigation, such as the login page', () => {
    const { container } = renderNavigation(menu, null, null);
    expect(container.querySelector('nav')).toBeNull();
  });

  it('renders tab counts, failing/partial marks, and unavailable locks with accessible names', () => {
    vi.mocked(useSidebarItems).mockReturnValue([
      entry('workloads', {
        subList: [entry('Pods'), entry('Deployments'), entry('DaemonSets')],
      }),
    ]);
    const store = configureStore({ reducer: reducers });
    store.dispatch(setSidebarSelected({ item: 'workloads', sidebar: DefaultSidebars.IN_CLUSTER }));
    const initialStatus: TabStatusMap = {
      workloads: { total: 10, failed: 2 },
      Deployments: { total: 4, degraded: 1 },
      DaemonSets: { unavailable: true },
    };
    render(
      <TestContext store={store}>
        <ThemeProvider theme={createMuiTheme({ name: 'Test', layout: 'sections' })}>
          <TabStatusProvider initialStatus={initialStatus}>
            <SectionTabs />
          </TabStatusProvider>
        </ThemeProvider>
      </TestContext>
    );

    const tabs = screen.getByRole('navigation', { name: 'Workloads' });
    expect(within(tabs).getByRole('link', { name: 'All, 10, 2 failing' })).toHaveAttribute(
      'aria-current',
      'page'
    );
    expect(
      within(tabs).getByRole('link', { name: 'Deployments, 4, 1 partial' })
    ).toBeInTheDocument();
    expect(within(tabs).getByRole('link', { name: 'DaemonSets, unavailable' })).toBeInTheDocument();
    expect(within(tabs).getByRole('link', { name: 'Pods' })).toBeInTheDocument();
  });
});

function HistoryCapture({
  onHistory,
}: {
  onHistory: (history: ReturnType<typeof useHistory>) => void;
}) {
  onHistory(useHistory());
  return null;
}

describe('cluster rail', () => {
  function renderRail({
    sidebar = DefaultSidebars.IN_CLUSTER,
    item = 'Pods',
    isPhone = false,
    drawerOpen = false,
    hideAppBar = false,
    removeSearchAction = false,
    withGlobalSearch = false,
  }: {
    sidebar?: DefaultSidebars;
    item?: string;
    isPhone?: boolean;
    drawerOpen?: boolean;
    hideAppBar?: boolean;
    removeSearchAction?: boolean;
    withGlobalSearch?: boolean;
  } = {}) {
    let history!: ReturnType<typeof useHistory>;
    vi.mocked(useMediaQuery).mockImplementation(query =>
      isPhone ? String(query).includes('759') : false
    );
    vi.mocked(useSidebarItems).mockReturnValue([entry('home'), ...menu]);
    const store = configureStore({ reducer: reducers });
    const cluster = (name: string) => ({ name, auth_type: '', meta_data: {} });
    store.dispatch(
      setConfig({ clusters: { 'prod-eu': cluster('prod-eu'), staging: cluster('staging') } })
    );
    store.dispatch(setSidebarSelected({ item, sidebar }));
    if (isPhone) {
      store.dispatch(setWhetherSidebarOpen(drawerOpen));
    }
    if (hideAppBar) {
      store.dispatch(uiSlice.actions.setHideAppBar(true));
    }
    if (removeSearchAction) {
      store.dispatch(
        setAppBarActionsProcessor({
          id: 'remove-search',
          processor: ({ actions }) =>
            actions.filter(
              a =>
                !(
                  typeof a === 'object' &&
                  a &&
                  'id' in a &&
                  a.id === DefaultAppBarAction.GLOBAL_SEARCH
                )
            ),
        })
      );
    }

    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });

    const rendered = render(
      <QueryClientProvider client={queryClient}>
        <TestContext
          store={store}
          {...(sidebar === DefaultSidebars.IN_CLUSTER
            ? { routerMap: { cluster: 'prod-eu' }, urlPrefix: '/c' }
            : {})}
        >
          <ThemeProvider theme={createMuiTheme({ name: 'Test', layout: 'sections' })}>
            <ClusterRail />
            {withGlobalSearch && <GlobalSearch hiddenTrigger />}
            <HistoryCapture
              onHistory={h => {
                history = h;
              }}
            />
          </ThemeProvider>
        </TestContext>
      </QueryClientProvider>
    );

    return {
      store,
      getHistory: () => history,
      ...rendered,
    };
  }

  it('shows clusters, All clusters, Search, Settings and Create in cluster mode and navigates Settings cleanly', async () => {
    const onOpenSearch = vi.fn();
    window.addEventListener('headlamp:open-global-search', onOpenSearch);
    try {
      const { getHistory } = renderRail();

      const nav = screen.getByRole('navigation', { name: 'Navigation' });
      expect(within(nav).getByRole('link', { name: 'prod-eu', current: true })).toBeInTheDocument();
      expect(within(nav).getByRole('link', { name: 'staging' })).not.toHaveAttribute(
        'aria-current'
      );
      expect(within(nav).getByRole('link', { name: 'All clusters' })).toHaveAttribute('href', '/');
      expect(within(nav).getByRole('button', { name: 'Create' })).toBeInTheDocument();

      await userEvent.click(within(nav).getByRole('button', { name: 'Search' }));
      expect(onOpenSearch).toHaveBeenCalledTimes(1);

      // Click Settings and assert query string is not percent-encoded into pathname.
      await userEvent.click(within(nav).getByRole('link', { name: 'Settings' }));
      expect(getHistory().location.pathname).toBe('/settings/cluster');
      expect(getHistory().location.search).toBe('?c=prod-eu');
    } finally {
      window.removeEventListener('headlamp:open-global-search', onOpenSearch);
    }
  });

  it('returns focus to the rail Search button when closing GlobalSearch with Escape', async () => {
    renderRail({ withGlobalSearch: true });

    const nav = screen.getByRole('navigation', { name: 'Navigation' });
    const searchBtn = within(nav).getByRole('button', { name: 'Search' });

    await userEvent.click(searchBtn);
    const input = await screen.findByPlaceholderText('Search resources, pages, clusters by name');
    expect(input).toHaveFocus();

    await userEvent.keyboard('{Escape}');
    await waitFor(() => {
      expect(searchBtn).toHaveFocus();
    });
  });

  it('hides rail Search when the app bar is hidden or a plugin removes global search', () => {
    const { unmount } = renderRail({ hideAppBar: true });
    expect(screen.queryByRole('button', { name: 'Search' })).not.toBeInTheDocument();
    unmount();

    renderRail({ removeSearchAction: true });
    expect(screen.queryByRole('button', { name: 'Search' })).not.toBeInTheDocument();
  });

  it('preserves query params from plugin URLs merged with active namespace filter', () => {
    renderNavigation(
      [...menu, entry('pluginPage', { url: '/custom/page?view=summary' })],
      'storageClasses',
      DefaultSidebars.IN_CLUSTER,
      ['prod']
    );
    expect(screen.getByRole('link', { name: 'pluginPage' })).toHaveAttribute(
      'href',
      '/custom/page?view=summary&namespace=prod'
    );
  });

  it('links Settings to general settings and marks All clusters current outside a cluster', () => {
    renderRail({ sidebar: DefaultSidebars.HOME, item: 'home' });

    const nav = screen.getByRole('navigation', { name: 'Navigation' });
    expect(
      within(nav).getByRole('link', { name: 'All clusters', current: 'page' })
    ).toHaveAttribute('href', '/');
    expect(within(nav).getByRole('link', { name: 'Settings' })).toHaveAttribute(
      'href',
      '/settings/general'
    );
    expect(within(nav).queryByRole('button', { name: 'Create' })).not.toBeInTheDocument();
  });

  it('keeps the phone drawer closed until the user explicitly opens it', () => {
    renderRail({ isPhone: true, drawerOpen: false });
    expect(screen.queryByRole('navigation', { name: 'Navigation' })).not.toBeInTheDocument();
  });

  it('renders a closable drawer on phone widths when opened', async () => {
    const { store } = renderRail({ isPhone: true, drawerOpen: true });

    const nav = screen.getByRole('navigation', { name: 'Navigation' });
    expect(within(nav).getByRole('link', { name: 'prod-eu' })).toBeInTheDocument();

    await userEvent.click(within(nav).getByRole('button', { name: 'Close' }));
    expect(store.getState().sidebar.isSidebarOpen).toBe(false);
  });
});
