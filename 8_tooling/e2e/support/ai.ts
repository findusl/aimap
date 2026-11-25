import { randomUUID } from 'node:crypto';
import { expect } from '@playwright/test';
import { DeciderFixture, type Decision } from '../fixtures/ai/decider';
import type { ImapMailbox } from '../fixtures/imap/mailbox';
import { test as connectionTest } from './connections';

export const test = connectionTest.extend<{ ai: DeciderFixture }>({
  ai: async ({}, use) => {
    const ai = await DeciderFixture.start();
    try {
      await use(ai);
    } finally {
      await ai.close();
    }
  },
});

export const receiptQuestion = 'Is this a receipt?';
export const categoryQuestion = 'Which category fits?';
export const paymentQuestion = 'Is payment due?';
export const approvalQuestion = 'Is this approved?';

export function prepareMail(subject: string, passage?: string) {
  const id = `${randomUUID()}@example.test`;
  const body = [`Mailbox test reference ${id}`, passage].filter(Boolean).join('\n\n');
  return { id, subject, body };
}

export async function deliverForDecision(
  mailbox: ImapMailbox, ai: DeciderFixture, subject: string,
  answers: Record<string, Decision>, passage?: string,
) {
  const mail = prepareMail(subject, passage);
  await Promise.all(Object.entries(answers).map(([question, answer]) => ai.answer(mail.id, question, answer, passage)));
  return mailbox.deliver(mail);
}

export async function expectQuestion(ai: DeciderFixture, id: string, question: string) {
  await expect.poll(() => ai.count(id, question), {
    message: `Expected the decider to receive "${question}" for ${id}`,
  }).toBeGreaterThan(0);
}

export async function expectDecisionStatus(ai: DeciderFixture, id: string, question: string, status: number) {
  await expect.poll(async () => (await ai.observe(id, question)).lastStatus, {
    message: `Expected the decider to respond with HTTP ${status} for "${question}" for ${id}`,
  }).toBe(status);
}
