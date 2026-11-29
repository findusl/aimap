export class ApiError extends Error {
  constructor(status, body) {
    super(body?.message || 'The request could not be completed.');
    this.status = status;
    this.issues = Array.isArray(body?.issues) ? body.issues : [];
  }
}

export function connectionPath(id) {
  return `/connections/${encodeURIComponent(id)}`;
}

export function rulePath(connectionId, ruleId) {
  const rules = `${connectionPath(connectionId)}/rules`;
  return ruleId === undefined ? rules : `${rules}/${encodeURIComponent(ruleId)}`;
}

export function errorMessage(error, fallback) {
  return error instanceof ApiError ? error.message : fallback;
}

export async function request(path, { method = 'GET', body, signal, emptyAccepted = false } = {}) {
  const headers = { Accept: 'application/json' };
  if (body !== undefined) headers['Content-Type'] = 'application/json';

  const response = await fetch(`/api${path}`, {
    method,
    headers,
    body: JSON.stringify(body),
    signal,
    cache: 'no-store',
  });
  if (response.status === 204 || (response.status === 202 && emptyAccepted)) return;
  if (response.status === 202) {
    const location = response.headers.get('Location');
    const url = location && new URL(location, response.url);
    if (!url || url.origin !== window.location.origin || !url.pathname.startsWith('/api/')) {
      throw new Error('The application did not return a valid save status URL.');
    }
    return { queuedPath: url.pathname.slice('/api'.length) + url.search };
  }

  const json = response.headers.get('content-type')?.includes('application/json')
    ? await response.json()
    : undefined;

  if (!response.ok) throw new ApiError(response.status, json);
  if (json === undefined) {
    throw new Error('The application did not return a JSON response.');
  }
  return json;
}
