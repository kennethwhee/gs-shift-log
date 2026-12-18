'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const steam = fs.readFileSync(path.join(root, 'maintenance', 'morning-meeting-steam-ois-probe-v1.js'), 'utf8');
const index = fs.readFileSync(path.join(root, 'index.html'), 'utf8');

// MORNING_STEAM_COAL_ZERO_V1 (client side): the server decides; the card shows it.
test('the card keeps the server coal rule through normalize and merge', () => {
  assert.match(steam, /MORNING_STEAM_COAL_ZERO_V1/);
  assert.match(steam, /requestId: text\(item\.id\),\s*steamCoalRule: coalRuleOf\(raw\)/);
  assert.match(steam, /restoredSales: Boolean\(!preferredSales && fallbackSales\),\s*steamCoalRule: coalRuleOf\(production\)/);
});

test('chips sit inside the rows so the card keeps its height', () => {
  assert.match(steam, /const COAL_CHIP_CLASS = "morning-steam-coal-chip"/);
  assert.match(steam, /value\.insertAdjacentElement\("beforebegin", chip\)/);
  assert.doesNotMatch(steam, /card\.appendChild\(note\)/);
  assert.match(steam, /text: "석탄 0"/);
  assert.match(steam, /text: "석탄 확인 전"/);
  assert.match(steam, /text: "석탄 0 확인"/);
  assert.match(steam, /morningCardOverride === "true" \? null : \(state\?\.chips\?\.\[key\] \|\| null\)/);
});

test('a result waiting for coal is re-read only for recent dates, with a limit', () => {
  assert.match(steam, /const COAL_REFRESH_MS = 60 \* 1000;/);
  assert.match(steam, /const COAL_REFRESH_LIMIT = 120;/);
  assert.match(steam, /const COAL_REFRESH_RECENT_DAYS = 7;/);
  assert.match(steam, /!isRecentSteamDate\(targetDate\)\) \{\s*clearCoalRefresh\(\);/);
  assert.match(steam, /reason === "timer" && document\.visibilityState === "hidden"/);
  assert.match(steam, /applySourceOwnership\(\);\s*scheduleCoalRefresh\(\);\s*\}/);
});

test('cofiring events are heard on window and document and filtered by date', () => {
  for (const name of ['morningMeetingClosedCofiringChanged', 'cofiring:closed-history-changed',
    'cofiring:estimate-calculated', 'cofiring:provisional-inline-updated']) {
    assert.ok(steam.includes(`"${name}"`), name);
  }
  assert.match(steam, /window\.addEventListener\(eventName, onCofiringChanged\);\s*document\.addEventListener\(eventName, onCofiringChanged\);/);
  assert.match(steam, /if \(eventDate && eventDate !== resolveTargetDate\(\)\) return;/);
});

test('a saved result still waiting for coal is checked against history before reuse', () => {
  assert.match(steam, /if \(!isCompleteSteamResult\(stored\) \|\| isCoalPending\(stored\)\) \{/);
});

test('index.html loads the new card script version', () => {
  assert.match(index, /morning-meeting-steam-ois-probe-v1\.js\?[^"]*&amp;coalZero=20261218-v1"/);
});
