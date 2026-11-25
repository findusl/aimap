import { expect } from '@playwright/test';
import {
  categoryQuestion, deliverForDecision, expectDecisionStatus, expectQuestion, paymentQuestion, receiptQuestion, test,
} from '../support/ai';
import {
  category, fileAiReceipts, readAiReceipts, readCheckedInvoices, receipts, type Rule,
} from '../support/rules';
import { expectMessage, expectSortingState, sortingConnection } from '../support/sorting';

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

for (const { title, rule, scores } of [
  {
    title: 'TC 017-01 — Receipt confidence at or above the threshold moves and marks read',
    rule: fileAiReceipts, scores: [[0.79, false], [0.80, true], [0.81, true], [0, false]],
  },
  {
    title: 'TC 041-01 — Negating the receipt condition matches below its threshold',
    rule: negatedReceipts, scores: [[0.79, true], [0.80, false], [0.81, false], [0, true]],
  },
] as const) {
  test(title, async ({ scenario, ai }) => {
    const account = await sortingConnection(scenario, rule);
    const arrivals = await Promise.all(scores.map(async ([score, matches], index) => ({
      id: await deliverForDecision(account.mailbox, ai, 'Receipt decision', { [receiptQuestion]: score }, receiptPassages[index]),
      matches,
    })));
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

const otherAtForty: Rule = {
  ...readAiReceipts, conditions: [{ ...category, choice: 'Other', confidence: '40' }],
};

for (const { title, rule, scores } of [
  {
    title: 'TC 018-01 — The selected option matches at or above its threshold',
    rule: readAiReceipts, scores: [[79, false], [80, true], [81, true], [5, false]],
  },
  {
    title: 'TC 042-01 — A nonwinning option still matches at its threshold',
    rule: otherAtForty, scores: [[60, true], [61, false]],
  },
] as const) {
  test(title, async ({ scenario, ai }) => {
    const account = await sortingConnection(scenario, rule);
    const arrivals = await Promise.all(scores.map(async ([receiptPercent, matches]) => ({
      id: await deliverForDecision(account.mailbox, ai, 'Classify this message', {
        [categoryQuestion]: { Receipt: receiptPercent / 100, Other: (100 - receiptPercent) / 100 },
      }),
      matches,
    })));
    for (const { id, matches } of arrivals) {
      await expectQuestion(ai, id, categoryQuestion);
      if (matches) await expectMessage(account.mailbox, id, 'INBOX', true);
    }
    await expectSortingState(account, [rule]);
    for (const { id, matches } of arrivals) await expectMessage(account.mailbox, id, 'INBOX', matches);
  });
}

test('TC 019-01 — Mail is read only when the text and both AI conditions match', async ({ scenario, ai }) => {
  const account = await sortingConnection(scenario, readCheckedInvoices);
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
  // Only a match needs both decisions. A failed condition may short-circuit the group.
  await expectQuestion(ai, arrivals[0].id, paymentQuestion);
  await expectQuestion(ai, arrivals[0].id, categoryQuestion);
  await expectMessage(account.mailbox, arrivals[0].id, 'INBOX', true);
  await expectSortingState(account, [readCheckedInvoices]);
  for (const { id, matches } of arrivals) await expectMessage(account.mailbox, id, 'INBOX', matches);
});

test('TC 019-02 — An unanswered negated AI question leaves the invoice unread', async ({ scenario, ai }) => {
  const account = await sortingConnection(scenario, readCheckedInvoices);
  const original = await deliverForDecision(account.mailbox, ai, 'invoice', {
    [paymentQuestion]: true, [categoryQuestion]: 'cannot-answer',
  });
  await expectDecisionStatus(ai, original, categoryQuestion, 422);
  await expectMessage(account.mailbox, original, 'INBOX', false);
  const next = await deliverForDecision(account.mailbox, ai, 'invoice', {
    [paymentQuestion]: true, [categoryQuestion]: { Business: 0.95, Spam: 0.05 },
  });
  await expectMessage(account.mailbox, next, 'INBOX', true);
  await expectSortingState(account, [readCheckedInvoices]);
  await expectMessage(account.mailbox, original, 'INBOX', false);
});
