import assert from "node:assert/strict";
import { afterEach, jest, test } from "@jest/globals";
import { authApi } from "../src/services/authApi.js";

afterEach(() => {
  jest.restoreAllMocks();
  jest.useRealTimers();
});

test("session lookup retries a temporary outage and restores the existing session", async () => {
  jest.useFakeTimers();
  const user = { id: "commissioner-1", role: "commissioner" };
  const fetch = jest.spyOn(globalThis, "fetch")
    .mockResolvedValueOnce(Response.json({}, { status: 503 }))
    .mockResolvedValueOnce(Response.json({ user }));

  const session = authApi.getCurrentUser();
  await jest.runAllTimersAsync();

  const restoredUser = (await session).user;
  assert.equal(restoredUser.id, user.id);
  assert.equal(restoredUser.role, user.role);
  assert.equal(fetch.mock.calls.length, 2);
  for (const [url, options] of fetch.mock.calls) {
    assert.equal(url, "/api/auth/me");
    assert.equal(options.credentials, "include");
  }
});

test("a rejected session is reported immediately", async () => {
  const fetch = jest.spyOn(globalThis, "fetch")
    .mockResolvedValueOnce(Response.json({}, { status: 401 }));

  await assert.rejects(authApi.getCurrentUser(), { status: 401 });
  assert.equal(fetch.mock.calls.length, 1);
});

test("a superseded session check stops before retrying", async () => {
  jest.useFakeTimers();
  const fetch = jest.spyOn(globalThis, "fetch")
    .mockRejectedValueOnce(new TypeError("Failed to fetch"));
  const controller = new AbortController();

  const rejected = assert.rejects(authApi.getCurrentUser({ signal: controller.signal }), {
    name: "AbortError",
  });
  await jest.advanceTimersByTimeAsync(1);
  controller.abort();
  await jest.runAllTimersAsync();
  await rejected;
  assert.equal(fetch.mock.calls.length, 1);
});
