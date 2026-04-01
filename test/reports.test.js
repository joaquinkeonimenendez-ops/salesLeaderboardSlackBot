import test from "node:test";
import assert from "node:assert/strict";

import {
  buildAllTimeLeaderboardParts,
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

test("buildAllTimeLeaderboardParts orders rows and splits long leaderboards into parts", async () => {
  const rows = Array.from({ length: 21 }, (_, index) => ({
    user_id: `U${String(index + 1).padStart(3, "0")}`,
    sale_count: 21 - index,
    total_annual_premium: 100000 - index
  }));

  const supabase = {
    from(tableName) {
      assert.equal(tableName, "leaderboard_all_time");

      const builder = {
        select(columns) {
          assert.equal(columns, "user_id, sale_count, total_annual_premium");
          return builder;
        },
        eq(column, value) {
          assert.equal(column, "workspace_id");
          assert.equal(value, "T123");
          return builder;
        },
        order() {
          return builder;
        },
        then(resolve, reject) {
          return Promise.resolve({ data: rows, error: null }).then(resolve, reject);
        }
      };

      return builder;
    }
  };

  const result = await buildAllTimeLeaderboardParts(supabase, "T123");

  assert.equal(result.error, null);
  assert.equal(result.parts.length, 2);
  assert.match(result.parts[0], /^\*All time leaderboard\*\n\nPart 1 of 2\n🥇 <@U001>/u);
  assert.match(result.parts[1], /^Part 2 of 2\n21\. <@U021>/u);
});
