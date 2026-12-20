/*
 * Copyright 2025 The Kubernetes Authors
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

import { ApiError } from './ApiError';

const MAX_RETRIES = 3;

// Retrying cannot change these answers. A 404 is what clusters return for optional
// resource types that are not installed, and views such as the Map wait for every list.
const PERMANENT_STATUSES = [401, 403, 404];

export function shouldRetryKubeRequest(failureCount: number, error: unknown) {
  if (error instanceof ApiError && PERMANENT_STATUSES.includes(error.status ?? 0)) {
    return false;
  }

  return failureCount < MAX_RETRIES;
}

export const kubeRequestRetry =
  import.meta.env.UNDER_TEST === 'true' ? false : shouldRetryKubeRequest;
