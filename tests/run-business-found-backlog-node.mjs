/**
 * BUG-4 — business_found repeats create avoidable service-worker work.
 * Run: node tests/run-business-found-backlog-node.mjs
 *
 * This runner imports the pure seam used by the production fix. It has no
 * Chrome dependency and exercises both guards as synchronous behavior.
 */

import {
    createBusinessFoundDedupe,
    createBusinessFoundTelemetry,
} from '../lib/businessFoundGuards.js';

let passed = 0;
let failed = 0;

function check(label, actual, expected) {
    if (actual === expected) {
        passed++;
        console.log(`  ok   ${label}`);
    } else {
        failed++;
        console.log(`  FAIL ${label}: expected ${expected}, got ${actual}`);
    }
}

console.log('\nBUG-4 — business_found sender guard\n');

const dedupe = createBusinessFoundDedupe({ maxEntries: 3 });
const first = {
    googleMapsUrl: 'https://maps.google.com/?cid=one',
    timestamp: 1000,
    title: 'Alfa',
    phone: '+39 010 1234567',
};

check('first identified card sends', dedupe.shouldSend(first), true);
check(
    'new placeId with stable URL sends',
    dedupe.shouldSend({ ...first, placeId: 'ChIJ-progressive', timestamp: 1500 }),
    true,
);
check(
    'identical observation with changed timestamp does not send',
    dedupe.shouldSend({ ...first, timestamp: 2000 }),
    false,
);
check(
    'changed field sends',
    dedupe.shouldSend({ ...first, timestamp: 3000, phone: '+39 010 7654321' }),
    true,
);
check(
    'returning to prior content remains suppressed',
    dedupe.shouldSend({ ...first, timestamp: 3500 }),
    false,
);
check(
    'second identity sends',
    dedupe.shouldSend({ ...first, googleMapsUrl: 'https://maps.google.com/?cid=two', timestamp: 4000 }),
    true,
);

const noIdentity = { timestamp: 5000, title: 'No stable identity' };
check('no-identity first observation sends', dedupe.shouldSend(noIdentity), true);
check('no-identity repeat is not suppressed', dedupe.shouldSend({ ...noIdentity, timestamp: 6000 }), true);

for (let i = 0; i < 12; i++) {
    dedupe.shouldSend({
        googleMapsUrl: `https://maps.google.com/?cid=cap-${i}`,
        timestamp: i,
        title: `Cap ${i}`,
    });
}
check('dedupe state obeys configured cap', dedupe.size <= 3, true);
console.log('\nBUG-4 — measured observation sequence\n');

const measuredDedupe = createBusinessFoundDedupe();
const measuredVariants = [
    { googleMapsUrl: 'https://maps.google.com/?cid=measured', title: 'Alfa' },
    { googleMapsUrl: 'https://maps.google.com/?cid=measured', title: 'Alfa', placeId: 'ChIJ-measured' },
    { googleMapsUrl: 'https://maps.google.com/?cid=measured', title: 'Alfa', placeId: 'ChIJ-measured', phone: '+39 010 1234567' },
    { googleMapsUrl: 'https://maps.google.com/?cid=measured', title: 'Alfa', placeId: 'ChIJ-measured', phone: '+39 010 1234567', address: 'Via Roma 1' },
    { googleMapsUrl: 'https://maps.google.com/?cid=measured', title: 'Alfa', placeId: 'ChIJ-measured', phone: '+39 010 1234567', address: 'Via Roma 1', website: 'https://alfa.example' },
    { googleMapsUrl: 'https://maps.google.com/?cid=measured', title: 'Alfa', placeId: 'ChIJ-measured', phone: '+39 010 1234567', address: 'Via Roma 1', website: 'https://alfa.example', rating: 4.8 },
];
const measuredRepeatCounts = [4, 4, 4, 4, 4, 5];
const measuredObservations = measuredVariants.flatMap((variant, variantIndex) => (
    Array.from({ length: measuredRepeatCounts[variantIndex] }, (_, repeatIndex) => ({
        ...variant,
        timestamp: 7_000 + variantIndex * 100 + repeatIndex,
    }))
));
let measuredSends = 0;
for (const observation of measuredObservations) {
    if (measuredDedupe.shouldSend(observation)) measuredSends++;
}
const measuredSuppressed = measuredObservations.length - measuredSends;
const measuredReduction = (measuredSuppressed / measuredObservations.length) * 100;
console.log(`Measured sequence: observations=${measuredObservations.length} sends=${measuredSends} suppressed_repeats=${measuredSuppressed} reduction=${measuredReduction}%`);
check('measured observation total', measuredObservations.length, 25);
check('measured sends total', measuredSends, 6);
check('measured suppressed repeats total', measuredSuppressed, 19);
check('measured traffic reduction percentage', measuredReduction, 76);

console.log('\nBUG-4 — business_found window telemetry\n');

let now = 10_000;
const reports = [];
const telemetry = createBusinessFoundTelemetry({
    clock: () => now,
    windowMs: 1_000,
    onWindow: (report) => reports.push(report),
});

telemetry.recordReceived();
telemetry.recordReceived();
telemetry.recordReceived();
telemetry.recordWrite();
telemetry.recordWrite();
telemetry.recordTimeout();
now += 1_000;
telemetry.flush();

check('one telemetry window is emitted', reports.length, 1);
check('window reports received count', reports[0]?.received, 3);
check('window reports write count', reports[0]?.writes, 2);
check('window reports timeout count', reports[0]?.timeouts, 1);

now += 500;
telemetry.recordReceived();
now += 500;
telemetry.flush();

check('later window is emitted', reports.length, 2);
check('later window resets received count', reports[1]?.received, 1);
check('later window resets write count', reports[1]?.writes, 0);
check('later window resets timeout count', reports[1]?.timeouts, 0);
check('prior telemetry report remains available', reports[0]?.received, 3);
let delayedNow = 0;
const delayedReports = [];
const delayedTelemetry = createBusinessFoundTelemetry({
    clock: () => delayedNow,
    windowMs: 1_000,
    onWindow: (report) => delayedReports.push(report),
});
delayedNow = 1_500;
delayedTelemetry.recordReceived();
check('delayed first event rolls over before recording', delayedReports[0]?.received, 0);
check('delayed first event lands in current window', delayedTelemetry.snapshot().received, 1);
delayedNow = 2_000;
delayedTelemetry.flush();
check('delayed event is reported in current window', delayedReports[1]?.received, 1);

console.log('\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
console.log(`Passed: ${passed}`);
console.log(`Failed: ${failed}`);
console.log(`Total: ${passed + failed}`);
console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
process.exit(failed === 0 ? 0 : 1);
