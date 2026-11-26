export async function runPool<Job>(
  jobs: readonly Job[], size: number, run: (job: Job) => Promise<void>,
) {
  const queue = jobs.entries();
  const failures: { error: unknown }[] = [];
  const workers = Array.from({ length: Math.min(size, jobs.length) }, async () => {
    // A synchronous iterator gives each worker the next queued chain once.
    for (const [index, job] of queue) {
      try {
        await run(job);
      } catch (error) {
        failures[index] = { error };
      }
    }
  });
  await Promise.all(workers);
  if (failures.length) {
    throw new AggregateError(failures.flatMap(failure => [failure.error]), 'Unable to execute the chain pool');
  }
}
