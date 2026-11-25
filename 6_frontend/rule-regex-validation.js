import { ApiError, request } from './api.js';

const checkDelay = 150;
const requestTimeout = 8000;

export function activateRegexValidation(signal, render) {
  const checks = new Map();

  function start(value) {
    const controller = new AbortController();
    const check = { state: 'pending', controller };
    checks.set(value, check);
    check.timer = setTimeout(async () => {
      const timeout = setTimeout(() => controller.abort(), requestTimeout);
      try {
        const result = await request('/rule-regex-validation', {
          method: 'POST', body: { value }, signal: controller.signal,
        });
        check.state = result === undefined ? 'valid' : 'failed';
      } catch (error) {
        check.message = error instanceof ApiError && error.status === 422
          ? error.issues.find(({ path }) => path === '/value')?.message
          : undefined;
        check.state = check.message ? 'invalid' : 'failed';
      } finally {
        clearTimeout(timeout);
      }
      if (checks.get(value) === check) render();
    }, checkDelay);
  }

  function discard(value, check) {
    checks.delete(value);
    clearTimeout(check.timer);
    check.controller.abort();
  }

  signal.addEventListener('abort', () => {
    for (const [value, check] of checks) discard(value, check);
  }, { once: true });

  return {
    check(patterns, problems) {
      const activeValues = new Set(patterns.values());
      for (const [value, check] of checks) {
        if (!activeValues.has(value)) discard(value, check);
      }
      let pending = false;
      let failed = false;
      for (const [path, value] of patterns) {
        if (!checks.has(value)) start(value);
        const { state, message } = checks.get(value);
        if (state === 'invalid') problems.set(path, message);
        pending ||= state === 'pending';
        failed ||= state === 'failed';
      }
      return { pending, failed };
    },
    retry() {
      for (const [value, check] of checks) {
        if (check.state === 'failed') start(value);
      }
      render();
    },
  };
}
