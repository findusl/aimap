import { expect, test } from '@playwright/test';
import { replayFixtureInputsMatch, type CaseTrace } from '../chain/report';

const start = { fixture: 'imap-2', step: 1, input: { command: 'start', serverAddress: '127.0.0.2' } };
const deliver = {
  fixture: 'imap-2', step: 1,
  input: { command: 'deliver', messages: [{ id: 'mail@example.test', subject: 'invoice' }] },
};
const listen = (port: number) => ({ fixture: 'imap-2', step: 1, input: { command: 'listening', port } });

test('replay of a failure matches every fixture command from the failing case', () => {
  const recorded = { status: 'failed', fixtures: [start, listen(40100)] } satisfies Pick<CaseTrace, 'fixtures' | 'status'>;
  expect(replayFixtureInputsMatch(recorded, { status: 'failed', fixtures: [] })).toBe(false);
  expect(replayFixtureInputsMatch(recorded, { status: 'failed', fixtures: [start, deliver] })).toBe(false);
  expect(replayFixtureInputsMatch(recorded, { status: 'failed', fixtures: [start, listen(40200)] })).toBe(true);
});

test('replay allows a prefix only in the execution that stopped at a failure', () => {
  const passed = { status: 'passed', fixtures: [start, deliver] } satisfies Pick<CaseTrace, 'fixtures' | 'status'>;
  const failed = { status: 'failed', fixtures: [start] } satisfies Pick<CaseTrace, 'fixtures' | 'status'>;
  expect(replayFixtureInputsMatch(passed, failed)).toBe(true);
  expect(replayFixtureInputsMatch(failed, passed)).toBe(true);
  expect(replayFixtureInputsMatch({ ...failed, fixtures: [start, deliver] }, { ...passed, fixtures: [start] })).toBe(false);
});

test('replay matches a reused listening port by its earlier fixture', () => {
  const firstPort = 40100;
  const replayPort = 40200;
  const recordedHistory = [{ fixtures: [listen(firstPort), { ...listen(40101), fixture: 'imap-3' }] }];
  const actualHistory = [{ fixtures: [listen(replayPort), { ...listen(40201), fixture: 'imap-3' }] }];
  const reuse = (port: number) => ({
    status: 'passed', fixtures: [{ fixture: 'imap-4', step: 1, input: { command: 'start', port } }],
  } satisfies Pick<CaseTrace, 'fixtures' | 'status'>);
  expect(replayFixtureInputsMatch(reuse(firstPort), reuse(replayPort), recordedHistory, actualHistory)).toBe(true);
  expect(replayFixtureInputsMatch(reuse(firstPort), reuse(40201), recordedHistory, actualHistory)).toBe(false);
  expect(replayFixtureInputsMatch(reuse(firstPort), reuse(replayPort))).toBe(false);
});
