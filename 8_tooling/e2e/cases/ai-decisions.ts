import { expect } from '@playwright/test';
import { chainCase } from '../chain/cases';
import type { Decision } from '../fixtures/ai/decider';
import {
  categoryQuestion, deliverForDecision, expectDecisionStatus, expectQuestion, paymentQuestion, prepareMail, receiptQuestion,
} from '../support/ai';
import {
  category, fileAiReceipts, readAiReceipts, readCheckedInvoices, receipts, type Rule,
} from '../support/rules';
import { expectMessage, expectSortingState } from '../support/sorting';

const negatedReceipts: Rule = {
  ...fileAiReceipts,
  conditions: fileAiReceipts.conditions.map(condition => ({ ...condition, negate: true })),
};

const receiptPassages = [
  'A provisional record shows the card payment as pending.',
  'Payment received by bank transfer against this invoice.',
  'The till recorded the purchase as paid in full.',
  'Please reserve a table for four people on Friday.',
];

for (const { id, state, rule, scores } of [
  {
    id: '017-01', state: '017',
    rule: fileAiReceipts, scores: [[0.79, false], [0.80, true], [0.81, true], [0, false]],
  },
  {
    id: '041-01', state: '041',
    rule: negatedReceipts, scores: [[0.79, true], [0.80, false], [0.81, false], [0, true]],
  },
] as const) {
  chainCase(id, state, {}, async ({ chain, ai, step }) => {
    const account = chain.first;
    step(1);
    const arrivals = await Promise.all(scores.map(async ([score, matches], index) => ({
      id: await deliverForDecision(account.mailbox, ai, 'Receipt decision', { [receiptQuestion]: score }, receiptPassages[index]),
      matches,
    })));
    step(2);
    for (const { id, matches } of arrivals) {
      await expectQuestion(ai, id, receiptQuestion);
      if (matches) await expectMessage(account.mailbox, id, receipts, true);
    }
    await expectSortingState(account, [rule]);
    for (const { id, matches } of arrivals) {
      await expectMessage(account.mailbox, id, matches ? receipts : 'INBOX', matches);
      expect(await ai.observe(id, receiptQuestion)).toMatchObject({ count: 1, passageMismatches: 0 });
    }
  });
}

chainCase('017-07', '017', {}, async ({ chain, ai, step }) => {
  const account = chain.first;
  const subjectEvidence = 'Payment receipt for order NW-902';
  const senderEvidence = 'Northwind Receipt Service';
  const examples = [
    { subject: subjectEvidence, evidence: subjectEvidence },
    { subject: 'Your weekly update', senderName: senderEvidence, evidence: senderEvidence },
  ];
  step(1);
  const messages = await Promise.all(examples.map(async ({ subject, senderName, evidence }) => {
    const mail = prepareMail(account.mailbox, subject);
    await ai.answer(mail.id, receiptQuestion, true, evidence);
    return account.mailbox.deliver({ ...mail, senderName });
  }));

  step(2);
  for (const id of messages) {
    await expectMessage(account.mailbox, id, receipts, true);
    await expectDecisionStatus(ai, id, receiptQuestion, 200);
  }
  await expectSortingState(account, [fileAiReceipts]);
});

const otherAtForty: Rule = {
  ...readAiReceipts, conditions: [{ ...category, choice: 'Other', confidence: '40' }],
};

for (const { id, state, rule, scores } of [
  {
    id: '018-01', state: '018',
    rule: readAiReceipts, scores: [[79, false], [80, true], [81, true], [5, false]],
  },
  {
    id: '042-01', state: '042',
    rule: otherAtForty, scores: [[60, true], [61, false]],
  },
] as const) {
  chainCase(id, state, {}, async ({ chain, ai, step }) => {
    const account = chain.first;
    step(1);
    const arrivals = await Promise.all(scores.map(async ([receiptPercent, matches]) => ({
      id: await deliverForDecision(account.mailbox, ai, 'Classify this message', {
        [categoryQuestion]: { Receipt: receiptPercent / 100, Other: (100 - receiptPercent) / 100 },
      }),
      matches,
    })));
    step(2);
    for (const { id, matches } of arrivals) {
      await expectQuestion(ai, id, categoryQuestion);
      if (matches) await expectMessage(account.mailbox, id, 'INBOX', true);
    }
    await expectSortingState(account, [rule]);
    for (const { id, matches } of arrivals) await expectMessage(account.mailbox, id, 'INBOX', matches);
  });
}

chainCase('018-03', '018', {}, async ({ chain, ai, step }) => {
  const account = chain.first;
  const { ui } = account;
  const extended = { ...category, options: [...category.options, 'Statement', 'Notice'] };
  async function saveOptions(options: string[]) {
    await ui.edit(readAiReceipts.title);
    const condition = ui.condition('1');
    await condition.getByLabel('Answer options', { exact: true }).fill(options.join('\n'));
    await condition.getByRole('combobox', { name: 'Option to check', exact: true }).selectOption({ label: category.choice });
    await ui.save('edit');
  }

  step(1);
  await saveOptions(extended.options);
  await expectSortingState(account, [{ ...readAiReceipts, conditions: [extended] }]);

  step(2);
  const receipt = await deliverForDecision(account.mailbox, ai, 'Receipt', {
    [categoryQuestion]: { Receipt: 0.90625, Other: 0.03125, Statement: 0.03125, Notice: 0.03125 },
  });
  await expectDecisionStatus(ai, receipt, categoryQuestion, 200);
  await expectMessage(account.mailbox, receipt, 'INBOX', true);

  step(3);
  await saveOptions(category.options);
  await expectSortingState(account, [readAiReceipts]);
});

chainCase('019-01', '019', {}, async ({ chain, ai, step }) => {
  const account = chain.first;
  step(1);
  const examples = [
    { subject: 'invoice', due: true, spam: 5, matches: true },
    { subject: 'invoice', due: true, spam: 80, matches: false },
    { subject: 'invoice', due: false, spam: 5, matches: false },
    { subject: 'order', due: true, spam: 5, matches: false },
  ];
  const arrivals = await Promise.all(examples.map(async ({ subject, due, spam, matches }) => ({
    id: await deliverForDecision(account.mailbox, ai, subject, {
      [paymentQuestion]: due,
      [categoryQuestion]: { Spam: spam / 100, Business: (100 - spam) / 100 },
    }),
    matches,
  })));
  step(2);
  // Only a match needs both decisions. A failed condition may short-circuit the group.
  await expectQuestion(ai, arrivals[0].id, paymentQuestion);
  await expectQuestion(ai, arrivals[0].id, categoryQuestion);
  await expectMessage(account.mailbox, arrivals[0].id, 'INBOX', true);
  await expectSortingState(account, [readCheckedInvoices]);
  for (const { id, matches } of arrivals) await expectMessage(account.mailbox, id, 'INBOX', matches);
});

chainCase('019-02', '019', {}, async ({ chain, ai, step }) => {
  const account = chain.first;
  step(1);
  const unusable: { answer: Decision; status: number }[] = [
    { answer: 'cannot-answer', status: 422 },
    {
      answer: { malformed: { type: 'choice', choice: 'Business', confidence: 0.5, probabilities: { Business: 0.75, Spam: 0.05 } } },
      status: 200,
    },
    {
      answer: { malformed: { type: 'choice', choice: 'Notice', confidence: 0.9, probabilities: { Notice: 0.95, Spam: 0.05 } } },
      status: 200,
    },
  ];
  const earlier: string[] = [];
  for (const { answer, status } of unusable) {
    const id = await deliverForDecision(account.mailbox, ai, 'invoice', {
      [paymentQuestion]: true, [categoryQuestion]: answer,
    });
    earlier.push(id);
    await expectDecisionStatus(ai, id, categoryQuestion, status);
    await expectMessage(account.mailbox, id, 'INBOX', false);
  }
  step(2);
  const next = await deliverForDecision(account.mailbox, ai, 'invoice', {
    [paymentQuestion]: true, [categoryQuestion]: { Business: 0.95, Spam: 0.05 },
  });
  await expectMessage(account.mailbox, next, 'INBOX', true);
  await expectSortingState(account, [readCheckedInvoices]);
  for (const id of earlier) await expectMessage(account.mailbox, id, 'INBOX', false);
});
