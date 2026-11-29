import { expect } from '@playwright/test';
import { chainCase } from '../chain/cases';
import { approvalQuestion, deliverForDecision, expectDecisionStatus, expectQuestion, prepareMail, receiptQuestion } from '../support/ai';
import { ConnectionScenario, expectNotice, reconnectionTimeout } from '../support/connections';
import { fileAiReceipts, fileAndRead, fileReceipts, readApproved, readInvoices, receiptCondition, receipts, RuleUI } from '../support/rules';
import { expectMessage, expectSortingState, invoiceTextRule } from '../support/sorting';

async function withRuleObserver(ui: RuleUI, observe: (observer: RuleUI) => Promise<void>) {
  const page = await ui.page.context().newPage();
  try {
    await observe(new RuleUI(new ConnectionScenario(page), ui.name));
  } finally {
    await page.close();
  }
}

chainCase('008-02', '031', {}, async ({ chain, step }) => {
  const account = chain.first;
  const { ui, mailbox } = account;
  const [first, second] = chain.getMail('earlier');
  step(1);
  await ui.begin(fileReceipts);
  await expect(ui.applyExisting).not.toBeChecked();
  await ui.save('add');
  step(2);
  await expectSortingState(account, [fileReceipts]);
  const fresh = await mailbox.deliver({ subject: 'new invoice after the rule was saved' });
  await expectMessage(mailbox, fresh, receipts, false);
  await expectMessage(mailbox, first, 'INBOX', false);
  await expectMessage(mailbox, second, 'INBOX', false);
});

chainCase('008-03', '013', { produces: { textRule: invoiceTextRule } }, async ({ chain, step }) => {
  const account = chain.first;
  const { ui, mailbox } = account;
  const [first, second] = chain.getMail('earlier');
  step(1);
  await ui.begin(fileReceipts);
  await ui.applyExisting.check();
  await expectMessage(mailbox, first, 'INBOX', false);
  await expectMessage(mailbox, second, 'INBOX', false);
  step(2);
  await mailbox.move(second, 'Archive');
  await expectMessage(mailbox, second, 'Archive', false);
  await ui.save('add');
  step(3);
  await expectSortingState(account, [fileReceipts]);
  await expectMessage(mailbox, first, receipts, false);
  await expectMessage(mailbox, second, 'Archive', false);
});

chainCase('008-04', '013', { produces: { textRule: invoiceTextRule } }, async ({ chain, step }) => {
  const account = chain.first;
  const { ui, mailbox } = account;
  const [first, second] = chain.getMail('earlier');
  step(1);
  await mailbox.reject(first, 'move');
  await ui.create(fileReceipts, { applyExisting: true });
  step(2);
  await expect.poll(() => mailbox.rejectionCount(first, 'move')).toBeGreaterThan(0);
  await expectMessage(mailbox, second, receipts, false);
  await expectMessage(mailbox, first, 'INBOX', false);
  step(3);
  await mailbox.allow(first, 'move');
  await expectSortingState(account, [fileReceipts]);
  await expectMessage(mailbox, first, 'INBOX', false);
});

chainCase('031-01', '032', {}, async ({ chain, scenario, step }) => {
  const account = chain.first;
  const { mailbox, name } = account;
  step(1);
  await scenario.toggle(name);
  await scenario.expectState(account, 'Not connected');
  await expect.poll(() => mailbox.sessions()).toBe(0);
  step(2);
  await expectSortingState(account, [fileReceipts], 'Not connected');
  for (const id of chain.getMail('earlier')) await expectMessage(mailbox, id, 'INBOX', false);
});

chainCase('031-02', '023', {}, async ({ chain, ai, step }) => {
  const account = chain.first;
  const { ui, mailbox } = account;
  const [first, second] = chain.getMail('earlier');
  step(1);
  await ai.answer(first, approvalQuestion, true);
  await ai.answer(second, approvalQuestion, false);
  await chain.answerForCarriedInbox(mailbox, approvalQuestion);
  step(2);
  await ui.create(readApproved, { applyExisting: true });
  step(3);
  await expectQuestion(ai, first, approvalQuestion);
  await expectQuestion(ai, second, approvalQuestion);
  await expectSortingState(account, [fileReceipts, readApproved]);
  await expectMessage(mailbox, first, 'INBOX', true);
  await expectMessage(mailbox, second, 'INBOX', false);
});

chainCase('031-03', '023', {}, async ({ chain, scenario, ai, step }) => {
  const account = chain.first;
  const { ui, mailbox, name } = account;
  const [first, second] = chain.getMail('earlier');
  step(1);
  const originalDecision = await ai.hold(first, approvalQuestion);
  await ai.answer(second, approvalQuestion, false);
  await chain.answerForCarriedInbox(mailbox, approvalQuestion);
  await ui.create(readApproved, { applyExisting: true });
  await expectQuestion(ai, first, approvalQuestion);
  await expectMessage(mailbox, first, 'INBOX', false);

  step(2);
  await scenario.overview();
  expect(await originalDecision.pending()).toBe(true);
  await scenario.toggle(name);
  await scenario.expectState(account, 'Not connected');
  await expect.poll(() => mailbox.sessions()).toBe(0);
  await expectMessage(mailbox, first, 'INBOX', false);
  await mailbox.move(second, 'Archive');
  await expectMessage(mailbox, second, 'Archive', false);
  await ai.answer(first, approvalQuestion, true);
  await ai.answer(second, approvalQuestion, true);

  step(3);
  await scenario.toggle(name);
  await scenario.expectState(account, 'Connected');
  await expect.poll(() => ai.count(first, approvalQuestion)).toBe(2);
  await expectMessage(mailbox, first, 'INBOX', true);
  await expectMessage(mailbox, second, 'Archive', false);
  await expectSortingState(account, [fileReceipts, readApproved]);
});

for (const { variant, failure } of [
  { variant: 'AI cannot answer', failure: 'cannot-answer' },
  { variant: 'mailbox refuses read', failure: 'read' },
] as const) {
  chainCase('031-04', '028', { variant, produces: { failure, failureSource: 'opted-in-save' } }, async ({ chain, ai, step }) => {
    const account = chain.first;
    const { ui, mailbox } = account;
    const [failed, processed] = chain.getMail('earlier');
    step(1);
    await ai.answer(failed, approvalQuestion, failure === 'read' ? true : 'cannot-answer');
    if (failure === 'read') await mailbox.reject(failed, 'read');
    await ai.answer(processed, approvalQuestion, true);
    await chain.answerForCarriedInbox(mailbox, approvalQuestion);

    step(2);
    await ui.create(readApproved, { applyExisting: true });
    if (failure === 'read') {
      await expect.poll(() => mailbox.foldersAtFirstRejection(failed, 'read')).toEqual(['INBOX']);
    } else {
      await expectDecisionStatus(ai, failed, approvalQuestion, 422);
    }
    await expectMessage(mailbox, processed, 'INBOX', true);
    await expectMessage(mailbox, failed, 'INBOX', false);

    step(3);
    await mailbox.setRead(processed, false);
    await expectMessage(mailbox, processed, 'INBOX', false);
    await ai.answer(failed, approvalQuestion, true);
    if (failure === 'read') await mailbox.allow(failed, 'read');
    await ui.edit(readApproved.title);
    await ui.applyExisting.check();
    await ui.save('edit');

    step(4);
    await expectMessage(mailbox, processed, 'INBOX', true);
    expect(await mailbox.inspectAll(failed), 'The invoice whose previous rule run failed stays unread in the inbox')
      .toEqual([expect.objectContaining({ folder: 'INBOX', read: false })]);
    expect(await ai.count(failed, approvalQuestion)).toBe(1);
    await expectSortingState(account, [fileReceipts, readApproved]);
    chain.mail.failed = failed;
  });
}

chainCase('032-01', '033', {}, async ({ chain, step }) => {
  const account = chain.first;
  step(1);
  const third = await account.mailbox.deliver({ subject: 'third invoice' });
  step(2);
  await expectSortingState(account, [fileReceipts], 'Not connected');
  for (const id of [...chain.getMail('earlier'), third]) {
    await expectMessage(account.mailbox, id, 'INBOX', false);
  }
  chain.mail.waiting = third;
});

chainCase('033-01', '031', {}, async ({ chain, scenario, step }) => {
  const account = chain.first;
  const { mailbox, name } = account;
  const [first, second] = chain.getMail('earlier');
  const third = chain.getMail('waiting');
  step(1);
  await scenario.toggle(name);
  await scenario.expectState(account, 'Connected');
  await expectMessage(mailbox, third, receipts, false);
  step(2);
  await expectSortingState(account, [fileReceipts]);
  await expectMessage(mailbox, first, 'INBOX', false);
  await expectMessage(mailbox, second, 'INBOX', false);
  await expectMessage(mailbox, third, receipts, false);
});

chainCase('017-04', '017', {}, async ({ chain, scenario, ai, step }) => {
  const account = chain.first;
  const { ui, mailbox, name } = account;
  step(1);
  await scenario.toggle(name);
  await scenario.expectState(account, 'Not connected');
  await expect.poll(() => mailbox.sessions()).toBe(0);
  const mail = prepareMail(mailbox, 'invoice waiting at restart');
  const originalDecision = await ai.hold(mail.id, receiptQuestion);
  await mailbox.deliver(mail);
  await scenario.toggle(name);
  await expectQuestion(ai, mail.id, receiptQuestion);
  await ai.answer(mail.id, receiptQuestion, 0.7);

  step(2);
  await chain.answerForCarriedInbox(mailbox, receiptQuestion);
  await ui.edit(fileAiReceipts.title);
  const confidence = ui.condition('1').getByLabel('Minimum confidence (%)', { exact: true });
  await confidence.fill('60');
  await ui.applyExisting.check();
  await ui.saveButton.click();
  await expectNotice(ui.editor, 'rule-save-queued');
  await expect(scenario.page.getByTestId('rule-updated')).toBeHidden();
  await withRuleObserver(ui, (observer) => observer.expectDetails(fileAiReceipts));
  expect(await originalDecision.pending()).toBe(true);
  await expectMessage(mailbox, mail.id, 'INBOX', false);

  step(3);
  await originalDecision.release(false);
  await expectNotice(ui.region, 'rule-updated');
  await expectMessage(mailbox, mail.id, receipts, true);
  expect(await ai.count(mail.id, receiptQuestion)).toBe(2);
  await ui.edit(fileAiReceipts.title);
  await expect(confidence).toHaveValue('60');
  await expect(ui.applyExisting).not.toBeChecked();
  step(4);
  await confidence.fill(receiptCondition.confidence);
  await ui.save('edit');
  await expectSortingState(account, [fileAiReceipts]);
});

chainCase('017-05', '017', { timeout: 150_000 }, async ({ chain, scenario, ai, step }) => {
  const account = chain.first;
  const { ui, mailbox, name } = account;
  step(1);
  await scenario.toggle(name);
  await scenario.expectState(account, 'Not connected');
  await expect.poll(() => mailbox.sessions()).toBe(0);
  const waiting = prepareMail(mailbox, 'invoice waiting before the edit');
  const heldDecision = await ai.hold(waiting.id, receiptQuestion);
  await mailbox.deliver(waiting);
  await scenario.toggle(name);
  await scenario.expectState(account, 'Connected');
  await expect.poll(() => heldDecision.pending()).toBe(true);

  step(2);
  await ui.edit(fileAiReceipts.title);
  const confidence = ui.condition('1').getByLabel('Minimum confidence (%)', { exact: true });
  await confidence.fill('60');
  await expect(ui.applyExisting).not.toBeChecked();
  await ui.saveButton.click();
  await expectNotice(ui.editor, 'rule-save-queued');
  expect(await heldDecision.pending()).toBe(true);

  step(3);
  await mailbox.setOnline(false);
  await withRuleObserver(ui, async (observer) => {
    await observer.scenario.overview();
    await observer.scenario.expectState(account, 'Reconnecting');
    await ai.answer(waiting.id, receiptQuestion, 0.7);
    await mailbox.setOnline(true);

    step(4);
    await heldDecision.release(0.7);
    await observer.scenario.expectState(account, 'Connected', reconnectionTimeout);
  });

  await ui.expectSaved('edit');
  await expectMessage(mailbox, waiting.id, 'INBOX', false);
  await ui.edit(fileAiReceipts.title);
  await expect(confidence).toHaveValue('60');

  step(5);
  const incoming = await deliverForDecision(mailbox, ai, 'invoice delivered after the edit', { [receiptQuestion]: 0.7 });
  await expectMessage(mailbox, incoming, receipts, true);
  await expectMessage(mailbox, waiting.id, 'INBOX', false);

  step(6);
  await expect(ui.applyExisting).not.toBeChecked();
  await confidence.fill(receiptCondition.confidence);
  await ui.save('edit');
  await expectSortingState(account, [fileAiReceipts]);
});

chainCase('017-06', '017', {}, async ({ chain, scenario, ai, step }) => {
  const account = chain.first;
  const { ui, mailbox, name } = account;
  step(1);
  await scenario.toggle(name);
  await scenario.expectState(account, 'Not connected');
  const waiting = prepareMail(mailbox, 'invoice waiting during the stop');
  const heldDecision = await ai.hold(waiting.id, receiptQuestion);
  await mailbox.deliver(waiting);
  await scenario.toggle(name);
  await scenario.expectState(account, 'Connected');
  await expect.poll(() => heldDecision.pending()).toBe(true);

  step(2);
  await scenario.toggle(name);
  await scenario.expectState(account, 'Not connected');
  await expect.poll(() => mailbox.sessions()).toBe(0);
  await expectMessage(mailbox, waiting.id, 'INBOX', false);

  step(3);
  await ui.edit(fileAiReceipts.title);
  const confidence = ui.condition('1').getByLabel('Minimum confidence (%)', { exact: true });
  await confidence.fill('60');
  await expect(ui.applyExisting).not.toBeChecked();
  await ui.saveButton.click();
  const confirmation = ui.region.getByTestId('rule-updated');
  const queued = ui.editor.getByTestId('rule-save-queued');
  const result = confirmation.or(queued).filter({ visible: true });
  await expect(result).toBeVisible();
  expect(await confirmation.isVisible(), await result.innerText()).toBe(true);
  await expectNotice(ui.region, 'rule-updated');
  await ui.edit(fileAiReceipts.title);
  await expect(confidence).toHaveValue('60');
  await scenario.overview();
  await scenario.expectState(account, 'Not connected');
  await expectMessage(mailbox, waiting.id, 'INBOX', false);

  step(4);
  await ai.answer(waiting.id, receiptQuestion, 0.7);
  await scenario.toggle(name);
  await heldDecision.release(0.7);
  await scenario.expectState(account, 'Connected');
  await expectMessage(mailbox, waiting.id, receipts, true);

  step(5);
  await ui.edit(fileAiReceipts.title);
  await expect(ui.applyExisting).not.toBeChecked();
  await confidence.fill(receiptCondition.confidence);
  await ui.save('edit');
  await expectSortingState(account, [fileAiReceipts]);
});

chainCase('037-06', '015', { timeout: 150_000 }, async ({ chain, step }) => {
  const account = chain.first;
  const { ui, mailbox } = account;
  const earlier = chain.getMail('processed');
  step(1);
  await ui.edit(readInvoices.title);
  await ui.title.fill(fileAndRead.title);
  await ui.chooseFolder(receipts);
  await ui.applyExisting.check();
  step(2);
  await mailbox.setOnline(false);
  await withRuleObserver(ui, async (observer) => {
    await observer.scenario.overview();
    await observer.scenario.expectState(account, 'Reconnecting');
    await ui.saveButton.click();
    const failure = ui.editor.getByRole('alert', { name: 'Rule save error', exact: true });
    await expect(failure).toBeVisible();
    await expect(failure).toContainText('Could not check the inbox');
    await expect(ui.title).toHaveValue(fileAndRead.title);
    await expect(ui.folder).toHaveValue(receipts);
    await expect(ui.markRead).toBeChecked();
    await expect(ui.applyExisting).toBeChecked();
    await expect(ui.saveButton).toBeEnabled();
    await expectMessage(mailbox, earlier, 'INBOX', true);
    await observer.expectOrder(readInvoices.title);
    await observer.expectDetails(readInvoices);

    step(3);
    await mailbox.setOnline(true);
    await observer.scenario.overview();
    await observer.scenario.expectState(account, 'Connected', reconnectionTimeout);
  });
  await ui.save('edit');
  await expectMessage(mailbox, earlier, receipts, true);
  await expectSortingState(account, [fileAndRead]);
});

chainCase('003-05', '014', {}, async ({ chain, scenario, step }) => {
  const account = chain.first;
  const { mailbox, ui } = account;
  step(1);
  const [flagged, ordinary] = await mailbox.deliverBatch([
    { subject: 'invoice marked for deletion', deleted: true },
    { subject: 'ordinary invoice' },
  ]);
  await scenario.toggle(account.name);
  await scenario.expectState(account, 'Connected');

  step(2);
  await ui.create(readInvoices, { applyExisting: true });
  await expectMessage(mailbox, ordinary, 'INBOX', true, { deleted: false });
  await expectMessage(mailbox, flagged, 'INBOX', false, { deleted: true });

  step(3);
  await mailbox.setDeleted(flagged, false);
  await expectMessage(mailbox, flagged, 'INBOX', true, { deleted: false });
  await expectSortingState(account, [readInvoices]);
});
