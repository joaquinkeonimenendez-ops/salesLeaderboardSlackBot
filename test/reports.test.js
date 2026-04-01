import test from "node:test";
import assert from "node:assert/strict";

import {
  buildMonthToDateLeaderboardParts,
  buildMonthlySalesReportParts,
  buildWeeklySalesReportParts
} from "../api/slack/commands.js";
import { createSalesQueryRecorder } from "../test-support/helpers.js";

test("buildWeeklySalesReportParts queries the previous business week in Los Angeles time", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: new Date("2026-04-01T18:00:00.000Z") });

  const { state, supabase } = createSalesQueryRecorder();
  const result = await buildWeeklySalesReportParts(supabase, "T123");

  assert.equal(result.error, null);
  assert.equal(state.workspaceId, "T123");
  assert.equal(state.selectedColumns, "user_id, annual_premium, timestamp");
  assert.equal(state.gteValue, "2026-03-22T07:00:00.000Z");
  assert.equal(state.ltValue, "2026-03-29T07:00:00.000Z");
  assert.deepEqual(result.parts, [":calendar: WEEKLY RESULTS\nMar 22, 2026 - Mar 28, 2026\nPart 1 of 1\nNo sales recorded yet."]);
});

test("buildMonthlySalesReportParts spans the previous calendar month across DST", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: new Date("2026-04-01T18:00:00.000Z") });

  const { state, supabase } = createSalesQueryRecorder();
  const result = await buildMonthlySalesReportParts(supabase, "T123");

  assert.equal(result.error, null);
  assert.equal(state.workspaceId, "T123");
  assert.equal(state.gteValue, "2026-03-01T08:00:00.000Z");
  assert.equal(state.ltValue, "2026-04-01T07:00:00.000Z");
  assert.deepEqual(result.parts, [":calendar: MONTHLY RESULTS\nMar 1, 2026 - Mar 31, 2026\nPart 1 of 1\nNo sales recorded yet."]);
});

test("buildMonthToDateLeaderboardParts queries sales_data and splits long leaderboards into parts", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: new Date("2026-04-15T18:00:00.000Z") });

  const rows = Array.from({ length: 21 }, (_, index) => ({
    user_id: `U${String(index + 1).padStart(3, "0")}`,
    annual_premium: 100000 - index,
    timestamp: "2026-04-10T00:00:00.000Z"
  }));

  const state = {
    workspaceId: null,
    gteValue: null,
    ltValue: null,
    selectedColumns: null
  };

  const builder = {
    select(columns) {
      state.selectedColumns = columns;
      return builder;
    },
    eq(column, value) {
      assert.equal(column, "workspace_id");
      state.workspaceId = value;
      return builder;
    },
    gte(_column, value) {
      state.gteValue = value;
      return builder;
    },
    lt(_column, value) {
      state.ltValue = value;
      return Promise.resolve({ data: rows, error: null });
    }
  };

  const supabase = {
    from(tableName) {
      assert.equal(tableName, "sales_data");
      return builder;
    }
  };

  const result = await buildMonthToDateLeaderboardParts(supabase, "T123");

  assert.equal(result.error, null);
  assert.equal(state.workspaceId, "T123");
  assert.equal(state.selectedColumns, "user_id, annual_premium, timestamp");
  assert.equal(state.gteValue, "2026-04-01T07:00:00.000Z");
  assert.equal(state.ltValue, "2026-05-01T07:00:00.000Z");
  assert.equal(result.parts.length, 2);
  assert.match(result.parts[0], /^\*Month-to-date leaderboard\*\nApr 1, 2026 - Apr 15, 2026\nPart 1 of 2\n🥇 <@U001>/u);
  assert.match(result.parts[1], /^Part 2 of 2\n21\. <@U021>/u);
});
