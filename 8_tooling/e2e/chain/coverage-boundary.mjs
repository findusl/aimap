const response = await fetch(process.argv[2], {
  method: 'POST',
  redirect: 'error',
  signal: AbortSignal.timeout(10_000),
});
if (response.status !== 204) throw new Error(`Backend coverage boundary returned HTTP ${response.status}`);
