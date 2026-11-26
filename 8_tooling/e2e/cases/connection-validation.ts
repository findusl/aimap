import { expect, type Locator, type Page } from '@playwright/test';
import { chainCase } from '../chain/cases';
import {
  connectionEditor, expectEmptyOverview, openConnectionEditor,
} from '../support/connection-editor';
import { expectNotice } from '../support/connections';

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

async function checkFieldCorrection(editor: Locator, fieldName: string, invalid: string, valid: string, beforeCorrection: () => void) {
  const field = editor.getByLabel(fieldName, { exact: true });
  const error = editor.getByRole('alert', { name: `${fieldName} error`, exact: true });
  await field.fill(invalid);
  await expect(error).toBeVisible();
  await expect(error).toHaveText(/\S/, { useInnerText: true });
  await expectActions(editor, false);

  beforeCorrection();
  await field.fill(valid);
  await expect(field).toHaveValue(valid);
  await expect(error).toBeHidden();
  await expectActions(editor, true);
}

async function discardDraft(page: Page) {
  await page.goBack();
  await expectEmptyOverview(page);
}

for (const [label, value] of Object.entries({ ...validTextFields, Port: '993' })) {
  chainCase('001-05', '001', { variant: label }, async ({ page, step }) => {
    step(1);
    await openConnectionEditor(page);
    const editor = connectionEditor(page);
    await expectActions(editor, false);
    step(2);
    await completeTextFields(editor);
    await expect(editor.getByLabel('Port', { exact: true })).toHaveValue('993');
    await expectActions(editor, true);
    step(3);
    await checkFieldCorrection(editor, label, '', value, () => step(4));
    step(5);
    await discardDraft(page);
  });
}

for (const [variant, field, invalid, valid] of [
  ['whitespace-only name', 'Display name', '   ', 'Personal mail'],
  ['port below minimum', 'Port', '0', '1'],
  ['port above maximum', 'Port', '65536', '65535'],
]) {
  chainCase('001-08', '001', { variant }, async ({ page, step }) => {
    step(1);
    await openConnectionEditor(page);
    const editor = connectionEditor(page);
    await completeTextFields(editor);
    await expectActions(editor, true);
    await checkFieldCorrection(editor, field, invalid, valid, () => step(2));
    step(3);
    await discardDraft(page);
  });
}

for (const [security, port] of [
  ['Implicit TLS', '993'],
  ['STARTTLS', '143'],
  ['Unencrypted', '143'],
]) {
  chainCase('001-09', '001', { variant: security }, async ({ page, step }) => {
    step(1);
    await openConnectionEditor(page);
    const editor = connectionEditor(page);
    const securitySelect = editor.getByRole('combobox', { name: 'Connection security', exact: true });
    const portField = editor.getByLabel('Port', { exact: true });
    await expect(securitySelect.getByRole('option', { selected: true })).toHaveText('Implicit TLS');
    if (security !== 'Implicit TLS') {
      await securitySelect.selectOption({ label: security });
    }
    await expect(portField).toHaveValue(port);

    step(2);
    await completeTextFields(editor);
    await portField.fill('1993');
    await portField.press('Tab');
    await expect(portField).toHaveValue('1993');
    await expectActions(editor, true);
    step(3);
    await discardDraft(page);
  });
}

chainCase('001-10', '001', {}, async ({ page, scenario, step }) => {
  const mailbox = await scenario.mailbox('IMAP_PUSH', { online: false });
  const { serverAddress, port, security } = mailbox.settings;
  step(1);
  await openConnectionEditor(page);
  const editor = connectionEditor(page);
  const login = editor.getByRole('checkbox', { name: 'Use login', exact: true });
  await login.uncheck();
  await editor.getByLabel('Display name', { exact: true }).fill(validTextFields['Display name']);
  await editor.getByLabel('Server address', { exact: true }).fill(serverAddress);
  await editor.getByRole('combobox', { name: 'Connection security', exact: true }).selectOption({ label: security });
  await editor.getByLabel('Port', { exact: true }).fill(String(port));
  await expectActions(editor, true);

  step(2);
  await login.check();
  await expect(editor.getByLabel('Username', { exact: true })).toHaveValue('');
  await expect(editor.getByLabel('Password', { exact: true })).toHaveValue('');
  await expectActions(editor, false);
  await login.uncheck();
  await expectActions(editor, true);
  step(3);
  await editor.getByRole('button', { name: 'Test connection', exact: true }).click();
  await expectNotice(editor, 'connection-test-unreachable');
  step(4);
  await discardDraft(page);
});
