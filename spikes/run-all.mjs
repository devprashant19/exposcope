import { runSpikeS1 } from './s1-events.mjs';
import { runSpikeS2 } from './s2-planner.mjs';
import { runSpikeS3 } from './s3-cache.mjs';
import { runSpikeS4 } from './s4-exit-flush.mjs';

const results = [];
for (const fn of [runSpikeS1, runSpikeS2, runSpikeS3, runSpikeS4]) {
  const res = await fn();
  results.push(res);
  console.log(`\n=== ${res.spike}: ${res.pass ? 'PASS' : 'FAIL'} ===`);
  console.log(JSON.stringify(res, null, 2));
}
