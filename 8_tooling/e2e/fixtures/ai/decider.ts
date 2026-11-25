import { FixtureProcess } from '../process';

export type Decision = boolean | number | Record<string, number> | 'cannot-answer' | 'unavailable';

type Observation = {
  count: number;
  firstSeen: number | null;
  lastStatus: number | null;
  passageMismatches: number;
};

export class DeciderFixture {
  private constructor(private readonly process: FixtureProcess<{ port: number }>) {}

  static async start() {
    return new DeciderFixture(await FixtureProcess.start<{ port: number }>('ai'));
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

  async close() {
    // Queue the final command before EOF. The shutdown deadline also covers its reply.
    const [errors] = await Promise.all([
      this.process.request<string[]>({ command: 'errors' }),
      this.process.close(),
    ]);
    if (errors.length) throw new Error('Decider fixture received unexpected input: ' + errors.join('; '));
  }
}
