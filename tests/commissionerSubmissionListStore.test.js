import assert from "node:assert/strict";
import { addDays, format, subMonths } from "date-fns";
import { test } from "@jest/globals";

import {
  COMMISSIONER_TABLE_DEFAULT_END_PAD_DAYS,
  createDefaultCommissionerTableFilters,
  filterCommissionerSubmissionsForTable,
} from "../src/lib/submissions/commissionerSubmissionListFilters.js";
import {
  CommissionerSubmissionListStore,
  isCommissionerListSurface,
} from "../src/lib/submissions/commissionerSubmissionListStore.js";

test("default commissioner filters cover one year and pad the end date by two days", () => {
  const now = new Date(2026, 11, 7, 12);
  const defaults = createDefaultCommissionerTableFilters(now);
  assert.equal(defaults.createdFrom, "2025-12-07");
  const recent = {
    id: "recent",
    type: "feedback",
    created_at: now.toISOString(),
    dissemination_areas: { community_name: "Toronto" },
  };
  const older = {
    id: "older",
    type: "feedback",
    created_at: subMonths(now, 2).toISOString(),
    dissemination_areas: { community_name: "Ottawa" },
  };

  assert.equal(
    format(defaults.dateEnd, "yyyy-MM-dd"),
    format(addDays(now, COMMISSIONER_TABLE_DEFAULT_END_PAD_DAYS), "yyyy-MM-dd"),
  );
  assert.equal(defaults.createdTo, format(defaults.dateEnd, "yyyy-MM-dd"));

  const filtered = filterCommissionerSubmissionsForTable(
    [recent, older],
    {
      createdFrom: defaults.createdFrom,
      createdTo: defaults.createdTo,
      query: "tor",
    },
  );

  assert.equal(filtered.length, 1);
  assert.equal(filtered[0].id, "recent");
});

test("commissioner list cache is only live on table and workspace surfaces", () => {
  assert.equal(isCommissionerListSurface("/dashboard"), false);
  assert.equal(isCommissionerListSurface("/dashboard/archivedTree"), false);
  assert.equal(isCommissionerListSurface("/dashboard/submissionsTable"), true);
  assert.equal(isCommissionerListSurface("/dashboard/graphs"), true);
  assert.equal(isCommissionerListSurface("/dashboard/workspace"), true);
  assert.equal(isCommissionerListSurface("/dashboard/workspace/submission-1"), true);
});

test("invalidate can skip notify so workspace tree can silent-refresh", () => {
  const store = new CommissionerSubmissionListStore();
  let notifies = 0;
  store.subscribe(() => {
    notifies += 1;
  });
  store.upsertItem({ id: "row-1", created_at: new Date().toISOString(), status: "pending" });
  notifies = 0;
  store.invalidate({ notify: false });
  assert.equal(notifies, 0);
  assert.deepEqual(store.getItems(), []);
});

test("remote row upsert and delete patch the commissioner list cache", () => {
  const store = new CommissionerSubmissionListStore();
  store.upsertItem({ id: "row-1", created_at: new Date().toISOString(), status: "pending" });
  assert.equal(store.getItems()[0].id, "row-1");
  store.removeItem("row-1");
  assert.deepEqual(store.getItems(), []);
});
