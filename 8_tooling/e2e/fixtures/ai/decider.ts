import { FixtureProcess, type FixtureObserver } from '../process';

type MalformedAnswer =
  | { type: 'noul'; noul: number }
  | { type: 'choice'; choice: string; confidence: number; probabilities: Record<string, number> };

export type Decision = boolean | number | Record<string, number> | 'cannot-answer' | 'unavailable'
  | { malformed: MalformedAnswer };

type Observation = {
  count: number;
  firstSeen: number | null;
  lastStatus: number | null;
  passageMismatches: number;
};

export class DeciderFixture {
  private reportedErrors = 0;

  private constructor(private readonly process: FixtureProcess<{ port: number }>) {}

  static async start(port: number, observe?: FixtureObserver) {
    return new DeciderFixture(await FixtureProcess.start<{ port: number }>('ai', [], {
      AIMAP_DECIDER_PORT: String(port),
    }, observe));
  }

  get port() {
    return this.process.ready.port;
  }

  answer(marker: string, question: string, decision: Decision, expectedPassage?: string) {
    return this.process.request({ command: 'answer', marker, question, decision, expectedPassage });
  }

  async hold(marker: string, question: string) {
    const hold = await this.process.request<number>({ command: 'hold', marker, question });
    return {
      pending: () => this.process.request<boolean>({ command: 'pending', hold }),
      release: (decision: Decision) => this.process.request({ command: 'release', hold, decision }),
    };
  }

  observe(marker: string, question: string) {
    return this.process.request<Observation>({ command: 'observe', marker, question });
  }

  async count(marker: string, question: string) {
    return (await this.observe(marker, question)).count;
  }

  async expectNoErrors() {
    const errors = await this.process.request<string[]>({ command: 'errors' });
    const unreported = errors.slice(this.reportedErrors);
    this.reportedErrors = errors.length;
    if (unreported.length) throw new Error('Decider fixture received unexpected input: ' + unreported.join('; '));
  }

  async close() {
    // Queue the final command before EOF. The shutdown deadline also covers its reply.
    const results = await Promise.allSettled([this.expectNoErrors(), this.process.close()]);
    const failures = results.flatMap(result => result.status === 'rejected' ? [result.reason] : []);
    if (failures.length) throw new AggregateError(failures, 'Unable to close the decision fixture');
  }
}
