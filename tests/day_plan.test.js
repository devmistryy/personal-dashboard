// Run: node tests/day_plan.test.js
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const el = { addEventListener() {}, classList: { contains: () => false } };
const ctx = { document: { getElementById: () => el }, MEM: {}, console };
vm.createContext(ctx);
vm.runInContext(fs.readFileSync(path.join(__dirname, '../js/dayPlan.js'), 'utf8'), ctx);
const { normDayPlan, resolveDayPlan, dayPlanStarter } = ctx;

// Nothing stored → empty plan with default wake/bed (what a new user gets).
let p = normDayPlan(undefined);
assert.deepStrictEqual(JSON.parse(JSON.stringify(p)), { wake: 8, bed: 23.5, items: [] });

// Bad items are dropped, bad numbers fall back, colors are checked.
p = normDayPlan({ wake: 99, bed: 'late', items: [
  { label: '', type: 'block', from: 1, to: 2 },               // no name
  { label: 'Backwards', type: 'block', from: 10, to: 9 },     // end before start
  { label: 'No time', type: 'block' },
  { label: 'Cutoff 0', type: 'cutoff', before: 0 },
  { label: 'Ok', type: 'block', from: 9, to: 10, color: 'red' },
] });
assert.strictEqual(p.wake, 8);
assert.strictEqual(p.bed, 23.5);
assert.strictEqual(p.items.length, 1);
assert.strictEqual(p.items[0].label, 'Ok');
assert.strictEqual(p.items[0].color, '#8A93A6');

// A wake-anchored block survives wake moving past its end.
p = normDayPlan({ wake: 10, items: [{ label: 'Morning', type: 'block', wake: true, to: 8.5 }] });
assert.strictEqual(p.items.length, 1);

// Cutoffs count back from bed; wake blocks follow the real wake time.
const plan = normDayPlan({ items: [
  { label: 'No caffeine', type: 'cutoff', icon: '☕', before: 10 },
  { label: 'Morning', type: 'block', wake: true, to: 9 },
] });
let r = resolveDayPlan(plan, 7, 23.5);
assert.strictEqual(r[0].from, 13.5);
assert.strictEqual(r[0].note, '10h before bed');
assert.strictEqual(r[1].from, 7);
r = resolveDayPlan(plan, 7, 22);
assert.strictEqual(r[0].from, 12);

// The starter schedule is valid as shipped and keeps the original cutoff times.
const starter = dayPlanStarter();
const sp = normDayPlan({ items: starter });
assert.strictEqual(sp.items.length, starter.length);
const times = Array.from(resolveDayPlan(sp, 8, 23.5).filter(x => x.cut).map(x => x.from));
assert.deepStrictEqual(times, [13.5, 20.5, 21.5, 22.5]);

// Dragging on the bar: snaps to 15 min, keeps length on move, stays in bounds.
const { dragDayPlanItem } = ctx;
const blk = { type: 'block', from: 10, to: 12 };
const drag = (it, mode, t, grab = 0) => JSON.parse(JSON.stringify(dragDayPlanItem(it, mode, t, grab, 6.75, 23.5, 8, 23.5)));
assert.deepStrictEqual(drag(blk, 'move', 11.1, 10.5), { type: 'block', from: 10.5, to: 12.5 });   // +0.6h → +0.5h
assert.deepStrictEqual(drag(blk, 'move', 0, 10.5), { type: 'block', from: 6.75, to: 8.75 });      // clamped at the left edge
assert.deepStrictEqual(drag(blk, 'move', 99, 10.5), { type: 'block', from: 21.5, to: 23.5 });     // clamped at bed, length kept
assert.strictEqual(drag(blk, 'l', 11.9).from, 11.75);                                             // can't pass the end (min 15 min)
assert.strictEqual(drag(blk, 'l', 11.99).from, 11.75);
assert.strictEqual(drag(blk, 'r', 9).to, 10.25);                                                  // can't pass the start
assert.strictEqual(drag(blk, 'r', 14.3).to, 14.25);
// A wake-anchored block can't move or change its start, only its end.
const morning = { type: 'block', wake: true, to: 8.5 };
assert.deepStrictEqual(drag(morning, 'move', 12, 8), morning);
assert.deepStrictEqual(drag(morning, 'l', 7), morning);
assert.strictEqual(drag(morning, 'r', 9.6).to, 9.5);
assert.strictEqual(drag(morning, 'r', 7).to, 8.25);                                               // wake is 8 → min 8:15
// A cutoff's `before` counts back from bed (23.5): the flag at 13:30 is 10h before.
const cut = { type: 'cutoff', before: 3 };
assert.strictEqual(drag(cut, 'cut', 13.5).before, 10);
assert.strictEqual(drag(cut, 'cut', 23.4).before, 0.25);                                          // never at/after bed
assert.strictEqual(drag(cut, 'cut', 0).before, 16.5);                                             // stays inside the bar (23.5 − 6.75 − 0.25)

// Sleep target: bed → next wake, across midnight.
const { dayPlanSleepHours, fmtSleep } = ctx;
assert.strictEqual(dayPlanSleepHours(8, 23.5), 8.5);
assert.strictEqual(dayPlanSleepHours(7, 22), 9);
assert.strictEqual(fmtSleep(8.5), '8h 30m');
assert.strictEqual(fmtSleep(9), '9h');
assert.strictEqual(fmtSleep(7.75), '7h 45m');

console.log('day_plan: ok');
