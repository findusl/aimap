export function chainConfig(env: NodeJS.ProcessEnv = process.env) {
  const workers = env.AIMAP_E2E_WORKERS ?? '1';
  if (workers !== '1' && workers !== '2' && workers !== '4') {
    throw new Error('AIMAP_E2E_WORKERS must be 1, 2 or 4');
  }
  if (workers !== '1' && (env.AIMAP_BASE_URL || env.AIMAP_DECIDER_URL)) {
    throw new Error('AIMAP_BASE_URL and AIMAP_DECIDER_URL require AIMAP_E2E_WORKERS=1');
  }
  const port = env.AIMAP_DECIDER_PORT || (env.AIMAP_BASE_URL || env.AIMAP_DECIDER_URL ? '43118' : '0');
  if (!/^\d+$/.test(port) || Number(port) > 65535) {
    throw new Error('AIMAP_DECIDER_PORT must be an integer from 0 to 65535');
  }
  const deciderPort = Number(port);
  if (workers !== '1' && deciderPort !== 0) {
    throw new Error('A fixed AIMAP_DECIDER_PORT requires AIMAP_E2E_WORKERS=1');
  }
  if (env.AIMAP_BASE_URL && deciderPort === 0) {
    throw new Error('AIMAP_BASE_URL requires a fixed AIMAP_DECIDER_PORT');
  }
  return { workers: Number(workers), deciderPort };
}
