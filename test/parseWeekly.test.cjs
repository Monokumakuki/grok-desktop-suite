const assert = require('node:assert/strict');
const Module = require('node:module');
const orig = Module._load;
Module._load = function(request, parent, isMain) {
  if (request === 'electron') return { BrowserWindow: class {} };
  return orig(request, parent, isMain);
};
const { parseWeekly } = require('../src/quota.cjs');

const cases = [
  ['Weekly SuperGrok Limit\n45% used', 55],
  ['Weekly Usage Limit:\nused 12.5%', 87.5],
  ['每周用量上限\n剩余 80%', 80],
  ['Weekly Usage\n23% remaining', 23],
  ['You have used 40% of your weekly usage pool this week.', 60],
  ['Usage\nWeekly usage pool\n18%', 82],
  ['用量池\n已用 7%', 93],
  ['Random 50%\nnot related', null],
  ['Sign in to continue', null],
  [`Today
55% used`, null],
  [`Storage used 75%
Plan info`, null],
  [`Weekly Usage
Product comparison gives 45% off`, null],
  [`Weekly Usage Limit
100% used`, 0],
];

for (const [text, expected] of cases) {
  const got = parseWeekly(text);
  if (expected == null) assert.equal(got, null, text);
  else {
    assert.ok(got, `expected quota for: ${text}`);
    assert.equal(got.remaining, expected, text);
  }
}
console.log('parseWeekly ok', cases.length);

