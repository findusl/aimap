export class ApiError extends Error {
  constructor(status, body) {
    super(body?.message || 'The request could not be completed.');
    this.status = status;
    this.issues = Array.isArray(body?.issues) ? body.issues : [];
  }
}

export async function request(path, { method = 'GET', body, signal } = {}) {
  const headers = { Accept: 'application/json' };
  if (body !== undefined) headers['Content-Type'] = 'application/json';

  const response = await fetch(`/api${path}`, {
    method,
    headers,
    body: JSON.stringify(body),
    signal,
    cache: 'no-store',
  });
  const json = response.headers.get('content-type')?.includes('application/json')
    ? await response.json()
    : undefined;

  if (!response.ok) throw new ApiError(response.status, json);
  if (response.status !== 204 && json === undefined) {
    throw new Error('The application did not return a JSON response.');
  }
  return json;
}
