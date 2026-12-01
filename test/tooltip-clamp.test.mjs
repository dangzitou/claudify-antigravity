import assert from 'node:assert/strict';
import test from 'node:test';
import { clampTooltipX, shouldEnableDashboardScroll } from '../src/daemon/analytics.mjs';

test('clampTooltipX keeps centered tooltip inside left and right edges', () => {
  // wrapW = 448, tipW = 140 => half = 70 => valid range [70, 378]
  assert.equal(clampTooltipX(10, 140, 448), 70);
  assert.equal(clampTooltipX(442, 140, 448), 378);
  assert.equal(clampTooltipX(220, 140, 448), 220);
  // Narrow container fallback: centers tooltip
  assert.equal(clampTooltipX(20, 200, 120), 60);
});

test('shouldEnableDashboardScroll only enables scroll when scrollHeight exceeds maxH + 2', () => {
  assert.equal(shouldEnableDashboardScroll(320, 400), false);
  assert.equal(shouldEnableDashboardScroll(402, 400), false);
  assert.equal(shouldEnableDashboardScroll(403, 400), true);
  assert.equal(shouldEnableDashboardScroll(400, 0), false);
});
