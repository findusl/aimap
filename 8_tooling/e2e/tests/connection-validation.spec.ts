import { expect, test, type Locator, type Page } from '@playwright/test';
import {
  connectionEditor, expectEmptyOverview, openConnectionEditor,
} from '../support/connection-editor';

const validTextFields = {
  'Display name': 'Personal mail',
  'Server address': 'mail.example.test',
  'Username': 'reader',
  'Password': 'test-mailbox-password',
};

async function completeTextFields(editor: Locator) {
  await editor.getByRole('checkbox', { name: 'Use login', exact: true }).check();
  for (const [label, value] of Object.entries(validTextFields)) {
    await editor.getByLabel(label, { exact: true }).fill(value);
  }
}

async function expectActions(editor: Locator, enabled: boolean) {
  for (const name of ['Save', 'Test connection']) {
    const button = editor.getByRole('button', { name, exact: true });
    await expect(button).toBeVisible();
    await expect(button).toBeEnabled({ enabled });
  }
}

async function checkFieldCorrection(editor: Locator, fieldName: string, invalid: string, valid: string) {
  const field = editor.getByLabel(fieldName, { exact: true });
  const error = editor.getByRole('alert', { name: `${fieldName} error`, exact: true });
  await field.fill(invalid);
  await expect(error).toBeVisible();
  await expect(error).toHaveText(/\S/, { useInnerText: true });
  await expectActions(editor, false);

  await field.fill(valid);
  await expect(field).toHaveValue(valid);
  await expect(error).toBeHidden();
  await expectActions(editor, true);
}

async function discardDraft(page: Page) {
  await page.goBack();
  await expectEmptyOverview(page);
}

test.beforeEach(async ({ page }) => {
  await page.goto('');
  await expectEmptyOverview(page);
  await openConnectionEditor(page);
});

for (const [label, value] of Object.entries({ ...validTextFields, Port: '993' })) {
  test(`TC 001-05 — Required field cleared and restored — ${label}`, async ({ page }) => {
    const editor = connectionEditor(page);
    await expectActions(editor, false);
    await completeTextFields(editor);
    await expect(editor.getByLabel('Port', { exact: true })).toHaveValue('993');
    await expectActions(editor, true);
    await checkFieldCorrection(editor, label, '', value);
    await discardDraft(page);
  });
}

for (const [variant, field, invalid, valid] of [
  ['whitespace-only name', 'Display name', '   ', 'Personal mail'],
  ['port below minimum', 'Port', '0', '1'],
  ['port above maximum', 'Port', '65536', '65535'],
]) {
  test(`TC 001-08 — Correcting invalid input — ${variant}`, async ({ page }) => {
    const editor = connectionEditor(page);
    await completeTextFields(editor);
    await expectActions(editor, true);
    await checkFieldCorrection(editor, field, invalid, valid);
    await discardDraft(page);
  });
}

for (const [security, port] of [
  ['Implicit TLS', '993'],
  ['STARTTLS', '143'],
  ['Unencrypted', '143'],
]) {
  test(`TC 001-09 — Default and custom port — ${security}`, async ({ page }) => {
    const editor = connectionEditor(page);
    const securitySelect = editor.getByRole('combobox', { name: 'Connection security', exact: true });
    const portField = editor.getByLabel('Port', { exact: true });
    await expect(securitySelect.getByRole('option', { selected: true })).toHaveText('Implicit TLS');
    if (security !== 'Implicit TLS') {
      await securitySelect.selectOption({ label: security });
    }
    await expect(portField).toHaveValue(port);

    await completeTextFields(editor);
    await portField.fill('1993');
    await portField.press('Tab');
    await expect(portField).toHaveValue('1993');
    await expectActions(editor, true);
    await discardDraft(page);
  });
}

test('TC 001-10 — Empty credentials block both actions only when login is enabled', async ({ page }) => {
  const editor = connectionEditor(page);
  const login = editor.getByRole('checkbox', { name: 'Use login', exact: true });
  await login.uncheck();
  await editor.getByLabel('Display name', { exact: true }).fill(validTextFields['Display name']);
  await editor.getByLabel('Server address', { exact: true }).fill(validTextFields['Server address']);
  await expectActions(editor, true);

  await login.check();
  await expect(editor.getByLabel('Username', { exact: true })).toHaveValue('');
  await expect(editor.getByLabel('Password', { exact: true })).toHaveValue('');
  await expectActions(editor, false);
  await login.uncheck();
  await expectActions(editor, true);
  await discardDraft(page);
});
