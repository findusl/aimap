import { ApiError, connectionPath, errorMessage, request } from './api.js';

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

function validate(settings, port, hasStoredPassword) {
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
    if (!settings.password && !hasStoredPassword) errors.password = 'Enter a password.';
  }
  return errors;
}

export function activateConnectionEditor(form, { connection, signal, onSaved }) {
  const inputs = Object.fromEntries(fields.map((field) => [field, form.elements.namedItem(field)]));
  const errors = Object.fromEntries(fields.map((field) => [field, form.querySelector(`#${field}-error`)]));
  const fieldset = form.querySelector('fieldset');
  const credentials = form.querySelector('[data-credentials]');
  const testButton = form.querySelector('[data-test]');
  const saveButton = form.querySelector('[type="submit"]');
  const testResult = form.querySelector('[data-test-result]');
  const requestError = form.querySelector('[data-editor-error]');
  const storedPasswordNote = form.querySelector('[data-testid="stored-password"]');
  const hasStoredPassword = Boolean(connection?.hasStoredPassword);
  const savePath = connection ? connectionPath(connection.id) : '/connections';
  const testPath = connection ? `${savePath}/test` : '/connection-tests';

  if (connection) {
    inputs.displayName.value = connection.displayName;
    inputs.serverAddress.value = connection.serverAddress;
    inputs.port.value = connection.port;
    inputs.security.value = connection.security;
    inputs.useLogin.checked = connection.useLogin;
    inputs.username.value = connection.username ?? '';
  }

  let customPort = inputs.port.value !== defaultPort(inputs.security.value);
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
      if (inputs.password.value) settings.password = inputs.password.value;
    }
    return settings;
  }

  function renderValidation(settings) {
    const problems = { ...validate(settings, inputs.port.value, hasStoredPassword), ...serverErrors };
    credentials.hidden = !settings.useLogin;
    storedPasswordNote.hidden = !settings.useLogin || !hasStoredPassword;
    inputs.username.required = settings.useLogin;
    inputs.password.required = settings.useLogin && !hasStoredPassword;
    inputs.username.disabled = inputs.password.disabled = !settings.useLogin;

    for (const field of fields) {
      const message = problems[field] || '';
      const alert = errors[field];
      if (alert.textContent !== message) alert.textContent = message;
      alert.hidden = !message;
      if (message) inputs[field].setAttribute('aria-invalid', 'true');
      else inputs[field].removeAttribute('aria-invalid');

      const descriptions = message ? [alert.id] : [];
      if (field === 'password' && !storedPasswordNote.hidden) descriptions.push(storedPasswordNote.id);
      if (descriptions.length) inputs[field].setAttribute('aria-describedby', descriptions.join(' '));
      else inputs[field].removeAttribute('aria-describedby');
    }

    const invalid = Object.keys(problems).length > 0;
    fieldset.disabled = saving;
    saveButton.disabled = invalid;
    saveButton.setAttribute('aria-disabled', saving);
    testButton.disabled = invalid || saving;
    testButton.setAttribute('aria-disabled', Boolean(activeTest));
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
    requestError.textContent = errorMessage(error, fallback);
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
    if (activeTest || testButton.disabled || !renderValidation(settings)) return;

    const test = new AbortController();
    activeTest = test;
    renderValidation(settings);
    requestError.hidden = true;
    showTestResult('Testing connection…');
    try {
      const result = await request(testPath, { method: 'POST', body: settings, signal: test.signal });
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
      await request(savePath, { method: connection ? 'PUT' : 'POST', body: settings });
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
