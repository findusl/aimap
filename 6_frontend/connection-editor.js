import { ApiError, request } from './api.js';

const fields = ['displayName', 'serverAddress', 'port', 'security', 'useLogin', 'username', 'password'];
const testFailureNotices = {
  noNewMailNotifications: 'connection-test-no-notifications',
  loginFailed: 'connection-test-login-failed',
  unreachable: 'connection-test-unreachable',
};

function defaultPort(security) {
  return security === 'implicitTls' ? '993' : '143';
}

function validServerAddress(address) {
  if (/[\s/#?@\\%]/u.test(address)) return false;

  // URL parsing recognizes IPv6 literals and internationalized hostnames.
  const host = address.includes(':') && !address.startsWith('[') ? `[${address}]` : address;
  try {
    const url = new URL(`http://${host}/`);
    if (url.hostname.startsWith('[')) return host.endsWith(']');
    const hostname = url.hostname.replace(/\.$/, '');
    return hostname.length <= 253 && hostname.split('.').every((label) =>
      /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(label)
    );
  } catch {
    return false;
  }
}

function validate(settings, port) {
  const errors = {};
  if (!settings.displayName.trim()) errors.displayName = 'Enter a display name.';
  if (!settings.serverAddress) {
    errors.serverAddress = 'Enter a server address.';
  } else if (!validServerAddress(settings.serverAddress)) {
    errors.serverAddress = 'Enter a hostname or IP address.';
  }
  if (!/^\d+$/.test(port) || settings.port < 1 || settings.port > 65535) {
    errors.port = port === '' ? 'Enter a port.' : 'Enter a whole number from 1 to 65535.';
  }
  if (settings.useLogin) {
    if (!settings.username) errors.username = 'Enter a username.';
    if (!settings.password) errors.password = 'Enter a password.';
  }
  return errors;
}

export function activateConnectionEditor(form, signal, onSaved) {
  const inputs = Object.fromEntries(fields.map((field) => [field, form.elements.namedItem(field)]));
  const errors = Object.fromEntries(fields.map((field) => [field, form.querySelector(`#${field}-error`)]));
  const fieldset = form.querySelector('fieldset');
  const credentials = form.querySelector('[data-credentials]');
  const testButton = form.querySelector('[data-test]');
  const saveButton = form.querySelector('[type="submit"]');
  const testResult = form.querySelector('[data-test-result]');
  const requestError = form.querySelector('[data-editor-error]');

  let customPort = false;
  let saving = false;
  let activeTest;
  const serverErrors = {};

  function readSettings() {
    const settings = {
      displayName: inputs.displayName.value,
      serverAddress: inputs.serverAddress.value.trim(),
      port: Number(inputs.port.value),
      security: inputs.security.value,
      useLogin: inputs.useLogin.checked,
    };
    if (settings.useLogin) {
      settings.username = inputs.username.value;
      settings.password = inputs.password.value;
    }
    return settings;
  }

  function renderValidation(settings) {
    const problems = { ...validate(settings, inputs.port.value), ...serverErrors };
    credentials.hidden = !settings.useLogin;
    inputs.username.required = inputs.password.required = settings.useLogin;
    inputs.username.disabled = inputs.password.disabled = !settings.useLogin;

    for (const field of fields) {
      const message = problems[field] || '';
      const alert = errors[field];
      if (alert.textContent !== message) alert.textContent = message;
      alert.hidden = !message;
      if (message) {
        inputs[field].setAttribute('aria-invalid', 'true');
        inputs[field].setAttribute('aria-describedby', alert.id);
      } else {
        inputs[field].removeAttribute('aria-invalid');
        inputs[field].removeAttribute('aria-describedby');
      }
    }

    const invalid = Object.keys(problems).length > 0;
    fieldset.disabled = saving;
    saveButton.disabled = invalid || saving;
    testButton.disabled = invalid || saving || Boolean(activeTest);
    return !invalid;
  }

  function showTestResult(message, kind = '', testId) {
    testResult.textContent = message;
    testResult.className = kind ? `notice ${kind}` : 'notice';
    testResult.hidden = !message;
    if (testId) testResult.dataset.testid = testId;
    else delete testResult.dataset.testid;
  }

  function showRequestError(error, fallback) {
    if (error instanceof ApiError && error.status === 422) {
      const unassigned = error.issues.filter(({ path, message }) => {
        const field = path.slice(1);
        if (!fields.includes(field)) return true;
        serverErrors[field] = message;
        return false;
      });
      if (error.issues.length > 0 && unassigned.length === 0) return;
    }
    requestError.hidden = false;
    requestError.textContent = error instanceof ApiError ? error.message : fallback;
  }

  form.addEventListener('input', ({ target }) => {
    delete serverErrors[target.name];
    if (target === inputs.port) customPort = inputs.port.value !== defaultPort(inputs.security.value);
    if (target === inputs.security && !customPort) {
      inputs.port.value = defaultPort(inputs.security.value);
      delete serverErrors.port;
    }
    if (target === inputs.useLogin) {
      delete serverErrors.username;
      delete serverErrors.password;
    }

    activeTest?.abort();
    activeTest = undefined;
    showTestResult('');
    requestError.hidden = true;
    renderValidation(readSettings());
  });

  testButton.addEventListener('click', async () => {
    const settings = readSettings();
    if (testButton.disabled || !renderValidation(settings)) return;

    const test = new AbortController();
    activeTest = test;
    renderValidation(settings);
    requestError.hidden = true;
    showTestResult('Testing connection…');
    try {
      const result = await request('/connection-tests', { method: 'POST', body: settings, signal: test.signal });
      if (test.signal.aborted) return;
      if (result.outcome === 'passed') {
        showTestResult('Connection test succeeded.', 'success', 'connection-test-success');
      } else {
        showTestResult(result.failure.message, 'error', testFailureNotices[result.failure.code]);
      }
    } catch (error) {
      if (test.signal.aborted) return;
      showTestResult('');
      showRequestError(error, 'Could not test the connection.');
    } finally {
      if (activeTest === test) {
        activeTest = undefined;
        renderValidation(readSettings());
      }
    }
  });

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const settings = readSettings();
    if (saving || !renderValidation(settings)) return;

    activeTest?.abort();
    activeTest = undefined;
    showTestResult('');
    saving = true;
    renderValidation(settings);
    requestError.hidden = true;
    try {
      await request('/connections', { method: 'POST', body: settings });
    } catch (error) {
      if (!signal.aborted) {
        showRequestError(error, 'Could not save the connection.');
        saving = false;
        renderValidation(readSettings());
      }
      return;
    }
    if (!signal.aborted) onSaved();
  });

  signal.addEventListener('abort', () => activeTest?.abort(), { once: true });
  renderValidation(readSettings());
}
