import { expect, test } from '@playwright/test';
import { LiveChain } from '../chain/live-chain';
import { expectEmptyOverview } from '../support/connection-editor';
import { ConnectionScenario } from '../support/connections';

test.skip(Boolean(process.env.AIMAP_BASE_URL), 'Requires a disposable managed deployment');

test('external cleanup leaves a foreign replacement at the same host and name', async ({ browser }) => {
  const chain = await LiveChain.start(browser, 'ownership', 1, 0);
  const owner = chain.scenario;
  const other = new ConnectionScenario(owner.page);
  try {
    const name = 'Shared connection name';
    const savedMailbox = await owner.mailbox();
    const saved = await owner.add(savedMailbox, name);
    await other.delete(saved);

    const differentMailbox = await other.mailbox();
    expect(differentMailbox.settings.serverAddress).toBe(savedMailbox.settings.serverAddress);
    expect(differentMailbox.settings.port).not.toBe(savedMailbox.settings.port);
    const foreign = await other.add(differentMailbox, name);
    await expect(owner.dispose(true)).rejects.toThrow('Unable to clean up scenario connections');
    await other.expectState(foreign, 'Connected');
  } finally {
    await other.dispose(false);
    await chain.close();
  }
});

test('external cleanup can identify a committed connection after the save response is lost', async ({ browser }) => {
  const chain = await LiveChain.start(browser, 'interrupted-ownership', 1, 0);
  const owner = chain.scenario;
  try {
    const mailbox = await owner.mailbox();
    const name = 'Connection with a lost save response';
    const address = '**/api/connections';
    await owner.page.route(address, async route => {
      if (route.request().method() !== 'POST') {
        await route.continue();
        return;
      }
      const response = await route.fetch();
      expect(response.status()).toBe(201);
      await route.abort();
    });
    await expect(owner.add(mailbox, name)).rejects.toThrow();
    await owner.page.unroute(address);
    await owner.overview();
    await expect(owner.row(name)).toBeVisible();
    await owner.dispose(true);
    await expectEmptyOverview(owner.page);
  } finally {
    await chain.close();
  }
});
