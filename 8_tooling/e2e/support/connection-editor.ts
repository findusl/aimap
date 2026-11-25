import { expect, type Page } from '@playwright/test';

export type ConnectionSecurity = 'Implicit TLS' | 'STARTTLS' | 'Unencrypted';

export interface ConnectionSettings {
  displayName: string;
  serverAddress: string;
  port: number;
  security: ConnectionSecurity;
  username: string;
  password: string;
}

export function connectionsOverview(page: Page) {
  return page.getByRole('region', { name: 'Connections', exact: true });
}

export function connectionList(page: Page) {
  return connectionsOverview(page).getByRole('list', { name: 'Saved connections', exact: true });
}

export async function expectEmptyOverview(page: Page) {
  const overview = connectionsOverview(page);
  await expect(overview).toBeVisible();
  const emptyMessage = overview.getByTestId('empty-connections');
  await expect(emptyMessage).toBeVisible();
  await expect(emptyMessage).toHaveText(/\S/, { useInnerText: true });
  await expect(overview.getByRole('listitem')).toHaveCount(0);
}

export function connectionEditor(page: Page) {
  return page.getByRole('form', { name: /^(Add|Edit) connection$/ });
}

export async function openConnectionEditor(page: Page) {
  await connectionsOverview(page).getByRole('button', { name: 'Add connection', exact: true }).click();
  await expect(page.getByRole('form', { name: 'Add connection', exact: true })).toBeVisible();
}

export async function fillConnectionEditor(page: Page, settings: ConnectionSettings) {
  const editor = connectionEditor(page);
  await editor.getByLabel('Display name', { exact: true }).fill(settings.displayName);
  await editor.getByLabel('Server address', { exact: true }).fill(settings.serverAddress);
  await editor.getByRole('combobox', { name: 'Connection security', exact: true }).selectOption({ label: settings.security });
  await editor.getByLabel('Port', { exact: true }).fill(String(settings.port));
  await editor.getByRole('checkbox', { name: 'Use login', exact: true }).check();
  await editor.getByLabel('Username', { exact: true }).fill(settings.username);
  if (settings.password !== '') {
    await editor.getByLabel('Password', { exact: true }).fill(settings.password);
  }
}
