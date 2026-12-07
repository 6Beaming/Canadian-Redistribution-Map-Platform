import assert from "node:assert/strict";
import { afterEach, jest, test } from "@jest/globals";
import { getSubmissionTableRowById } from "../../src/services/submissionListsApi.js";
import {
  getRealtimeSubmissionId,
  excludeBufferedCommissionerRows,
  reconcileCommissionerSubmissionRows,
  reconcileCommissionerSubmissionSnapshot,
  reconcileCommissionerSubmissionView,
  revealCommissionerSubmissionRows,
} from "../../src/lib/realtime/workspaceRealtime.js";

afterEach(() => jest.restoreAllMocks());

test("a creation lookup can recover from a missing row using the scoped list", async () => {
  const arrival = { id: "new-id", status: "pending", created_at: "2026-08-03T00:00:00Z" };
  const fetch = jest.spyOn(globalThis, "fetch")
    .mockResolvedValueOnce(Response.json({ error: "Submission not found." }, { status: 404 }))
    .mockResolvedValueOnce(Response.json({
      items: [{ id: "unrelated", title: `Mention of ${arrival.id}` }, arrival],
    }));

  const row = await getSubmissionTableRowById(arrival.id, { recoverCreation: true });
  assert.equal(fetch.mock.calls[0][0], "/api/submissions/table-row/new-id");
  assert.equal(fetch.mock.calls[1][0], "/api/submissions?query=new-id");
  const view = reconcileCommissionerSubmissionView(
    { visibleRows: [], bufferedRows: [] },
    { aggregateId: arrival.id, entity: "submission", operation: "create" },
    { id: row.id, submittedAt: row.created_at },
  );
  assert.deepEqual(view.bufferedRows.map((item) => item.id), [arrival.id]);
});

test("a missing submission is ignored while other lookup failures surface", async () => {
  const fetch = jest.spyOn(globalThis, "fetch")
    .mockResolvedValueOnce(Response.json({ error: "Submission not found." }, { status: 404 }))
    .mockResolvedValueOnce(Response.json({ items: [{ id: "unrelated" }] }))
    .mockResolvedValueOnce(Response.json({ error: "Database unavailable." }, { status: 503 }));

  assert.equal(await getSubmissionTableRowById("missing", { recoverCreation: true }), null);
  await assert.rejects(getSubmissionTableRowById("missing", { recoverCreation: true }), {
    message: "Database unavailable.", status: 503,
  });
  assert.equal(fetch.mock.calls.length, 3);
});

test("a fresh creation stays buffered even if background paging fetched it first", () => {
  const arrival = { id: "new", submittedAt: "2026-08-03T00:00:00Z" };
  const event = { aggregateId: arrival.id, entity: "submission", operation: "create" };
  const view = reconcileCommissionerSubmissionView(
    { visibleRows: [arrival], bufferedRows: [] }, event, arrival,
    [], { newSince: Date.parse("2026-08-02T00:00:00Z") },
  );
  assert.deepEqual(view, { visibleRows: [], bufferedRows: [arrival] });
});

test("cache refreshes and paging keep arrivals hidden until reveal", () => {
  const existing = Array.from({ length: 25 }, (_, index) => ({
    id: `old-${index}`, submittedAt: "2026-08-01T00:00:00Z",
  }));
  const arrival = { id: "new", submittedAt: "2026-08-03T00:00:00Z" };
  const event = { aggregateId: arrival.id, entity: "submission", operation: "create" };
  let view = reconcileCommissionerSubmissionView(
    { visibleRows: existing.slice(0, 10), bufferedRows: [] }, event, arrival,
  );
  const cache = [arrival, ...existing];
  for (const pageIndex of [0, 1, 0]) {
    const eligible = excludeBufferedCommissionerRows(cache, view.bufferedRows);
    view = { ...view, visibleRows: eligible.slice(pageIndex * 10, (pageIndex + 1) * 10) };
    assert.equal(view.visibleRows.length, 10);
    assert.equal(view.visibleRows.some((row) => row.id === arrival.id), false);
    assert.equal(view.bufferedRows.length, 1);
  }
  view = revealCommissionerSubmissionRows(view);
  assert.equal(excludeBufferedCommissionerRows(cache, view.bufferedRows)[0], arrival);
  assert.equal(view.bufferedRows.length, 0);
});

test("historical off-page updates and replayed creations do not increase the counter", () => {
  const view = { visibleRows: [], bufferedRows: [] };
  const historical = { id: "old", submittedAt: "2026-08-01T00:00:00Z" };
  for (const [entity, operation] of [["workspace.status", "update"], ["submission", "update"], ["submission", "create"]]) {
    assert.deepEqual(reconcileCommissionerSubmissionView(
      view, { aggregateId: historical.id, entity, operation }, historical, [],
      { newSince: Date.parse("2026-08-02T00:00:00Z") },
    ), view);
  }
  const arrival = { id: "new", submittedAt: "2026-08-03T00:00:00Z" };
  const event = { aggregateId: arrival.id, entity: "submission", operation: "create" };
  const buffered = reconcileCommissionerSubmissionView(view, event, arrival);
  assert.deepEqual(reconcileCommissionerSubmissionView(
    buffered, event, arrival, [], { newSince: Infinity },
  ), buffered);
  assert.deepEqual(reconcileCommissionerSubmissionView(
    view, event, arrival, [], { newSince: Infinity },
  ), view);
});

test("Issue 102 replaces one Commissioner Table row without resetting row order", () => {
  const current = [
    { id: "submission-2", submittedAt: "2026-08-02T00:00:00Z", status: "pending" },
    { id: "submission-1", submittedAt: "2026-08-01T00:00:00Z", status: "pending" },
  ];
  const updated = { ...current[1], status: "accepted" };
  const event = { aggregateId: "submission-1", entity: "workspace.status", operation: "update" };
  const hints = ["commissioner-table:submission:submission-1"];

  assert.equal(getRealtimeSubmissionId({ event, hints }), "submission-1");
  assert.deepEqual(
    reconcileCommissionerSubmissionRows(current, event, updated, hints),
    [current[0], updated],
  );
});

test("Issue 102 adds new rows and removes only supported submission deletes", () => {
  const current = [
    { id: "submission-1", submittedAt: "2026-08-01T00:00:00Z", status: "pending" },
  ];
  const created = { id: "submission-2", submittedAt: "2026-08-02T00:00:00Z", status: "pending" };

  assert.deepEqual(reconcileCommissionerSubmissionRows(
    current,
    { aggregateId: "submission-2", entity: "submission", operation: "create" },
    created,
  ), [created, current[0]]);
  assert.deepEqual(reconcileCommissionerSubmissionRows(
    current,
    { aggregateId: "submission-1", entity: "submission", operation: "delete" },
    null,
  ), []);
});

test("new Commissioner Table rows stay buffered until the viewer reveals them", () => {
  const visible = {
    id: "submission-1",
    submittedAt: "2026-08-01T00:00:00Z",
    status: "pending",
  };
  const newest = {
    id: "submission-3",
    submittedAt: "2026-08-03T00:00:00Z",
    status: "pending",
  };
  const older = {
    id: "submission-2",
    submittedAt: "2026-08-02T00:00:00Z",
    status: "pending",
  };
  let view = { visibleRows: [visible], bufferedRows: [] };

  view = reconcileCommissionerSubmissionView(
    view,
    { aggregateId: older.id, entity: "submission", operation: "create" },
    older,
  );
  view = reconcileCommissionerSubmissionView(
    view,
    { aggregateId: newest.id, entity: "submission", operation: "create" },
    newest,
  );

  assert.deepEqual(view.visibleRows, [visible]);
  assert.deepEqual(view.bufferedRows, [newest, older]);
  assert.deepEqual(revealCommissionerSubmissionRows(view), {
    visibleRows: [newest, older, visible],
    bufferedRows: [],
  });
});

test("existing Commissioner Table rows keep receiving realtime updates", () => {
  const visible = {
    id: "submission-1",
    submittedAt: "2026-08-01T00:00:00Z",
    status: "pending",
  };
  const buffered = {
    id: "submission-2",
    submittedAt: "2026-08-02T00:00:00Z",
    status: "pending",
  };
  const view = { visibleRows: [visible], bufferedRows: [buffered] };

  assert.deepEqual(reconcileCommissionerSubmissionView(
    view,
    { aggregateId: visible.id, entity: "workspace.status", operation: "update" },
    { ...visible, status: "accepted" },
  ), {
    visibleRows: [{ ...visible, status: "accepted" }],
    bufferedRows: [buffered],
  });
  assert.deepEqual(reconcileCommissionerSubmissionView(
    view,
    { aggregateId: buffered.id, entity: "workspace.status", operation: "update" },
    { ...buffered, status: "accepted" },
  ), {
    visibleRows: [visible],
    bufferedRows: [{ ...buffered, status: "accepted" }],
  });
});

test("Commissioner Table resync buffers newly discovered rows without reordering visible rows", () => {
  const visible = {
    id: "submission-1",
    submittedAt: "2026-08-01T00:00:00Z",
    status: "pending",
  };
  const newSubmission = {
    id: "submission-2",
    submittedAt: "2026-08-02T00:00:00Z",
    status: "pending",
  };

  assert.deepEqual(reconcileCommissionerSubmissionSnapshot(
    { visibleRows: [visible], bufferedRows: [] },
    [newSubmission, { ...visible, status: "accepted" }],
  ), {
    visibleRows: [{ ...visible, status: "accepted" }],
    bufferedRows: [newSubmission],
  });
});
