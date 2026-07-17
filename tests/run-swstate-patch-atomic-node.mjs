/**
 * lib/swState.js — F3: createSessionState.patch() atomic RMW (RED).
 *
 * Run: node tests/run-swstate-patch-atomic-node.mjs
 *
 * Bug (Review ATP 2026-07-17 §F3, swState.js:111-122):
 *   patch() fa get → {...current, ...partial} → set senza lock. Due patch()
 *   sovrapposte sulla stessa chiave leggono entrambe il valore pre-merge; il
 *   set() successivo scarta il campo della patch precedente. Impatto reale:
 *   run-loop dove pause() patcha {isPaused:true} mentre stop() patcha
 *   {shouldStop:true} → un campo perso → run stuck / non-stoppabile.
 */

import { installMockChromeStorage, createSessionState } from '../lib/swState.js';

let passed = 0, failed = 0;
function checkTrue(label, cond) {
    if (cond) { passed++; console.log(`  ✅ ${label}`); }
    else { failed++; console.log(`  ❌ ${label}: expected truthy, got ${JSON.stringify(cond)}`); }
}

console.log('\n━━━ F3: swState.patch() concurrent RMW ━━━\n');

installMockChromeStorage();
const state = createSessionState('c3_runloop', { isPaused: false, shouldStop: false, phase: 'idle' });

// Due patch sovrapposte sulla stessa chiave (pause vs stop).
await Promise.all([
    state.patch({ isPaused: true }),
    state.patch({ shouldStop: true }),
]);

const cur = await state.get();
checkTrue('isPaused survived concurrent patch', cur.isPaused === true);
checkTrue('shouldStop survived concurrent patch', cur.shouldStop === true);
checkTrue('untouched field preserved', cur.phase === 'idle');

console.log(`\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━`);
console.log(`Results: ${passed} passed, ${failed} failed`);
console.log(`━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━`);
// Exit esplicito per simmetria con gli altri runner del cluster C1.
process.exit(failed > 0 ? 1 : 0);
