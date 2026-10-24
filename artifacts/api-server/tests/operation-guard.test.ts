import assert from "node:assert/strict";
import { test } from "node:test";
import { AccountOperations, OperationError } from "../src/lib/apps-script/operation-guard";

test("busy operations have a distinct conflict and never consume the hourly allowance", () => {
  const guard = new AccountOperations();
  const first = guard.acquire("account-a", "generation", 0);
  assert.throws(() => guard.acquire("account-a", "preparation", 0), (error) => {
    assert.ok(error instanceof OperationError);
    assert.equal(error.status, 409); assert.equal(error.code, "operation_in_progress");
    assert.equal(error.retryAfterSeconds, 30); assert.match(error.message, /generation.*still running/);
    return true;
  });
  guard.acquire("account-b", "generation", 0).finish(false);
  first.finish(false);
  guard.acquire("account-a", "preparation", 0).finish(false);
});

test("failed attempts and duplicate cleanup do not use slots; hourly limits count five successful results", () => {
  const guard = new AccountOperations();
  for (let attempt = 0; attempt < 12; attempt++) {
    const lease = guard.acquire("owner", "generation", 0);
    lease.finish(false); lease.finish(true);
  }
  for (let attempt = 0; attempt < 5; attempt++) guard.acquire("owner", "generation", 0).finish(true);
  assert.throws(() => guard.acquire("owner", "generation", 30 * 60_000), (error) => {
    assert.ok(error instanceof OperationError);
    assert.equal(error.status, 429); assert.equal(error.code, "hourly_limit");
    assert.equal(error.retryAfterSeconds, 1800); assert.match(error.message, /30 minute/);
    return true;
  });
  // Preparations and deployments are not generation slots.
  guard.acquire("owner", "preparation", 30 * 60_000).finish(true);
  guard.acquire("owner", "deployment", 30 * 60_000).finish(true);
  guard.acquire("owner", "generation", 3_600_000).finish(true);
});

test("stalled work aborts, releases its account, and a late result cannot save or clear a newer operation", async () => {
  const guard = new AccountOperations(10);
  const lease = guard.acquire("owner", "generation", 0);
  let finishWork!: (value: string) => void;
  let signal!: AbortSignal;
  let saved = false;
  await assert.rejects(async () => {
    try {
      const result = await lease.run((abort) => {
        signal = abort;
        return new Promise<string>((resolve) => { finishWork = resolve; });
      });
      saved = !!result;
    } finally { lease.finish(false); }
  }, (error) => error instanceof OperationError && error.status === 504 && error.code === "operation_timeout");
  assert.equal(signal.aborted, true);
  const newer = guard.acquire("owner", "generation", 0);
  finishWork("late source");
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.equal(saved, false);
  lease.finish(true);
  assert.throws(() => guard.acquire("owner", "generation", 0), /still running/);
  newer.finish(false);
  guard.acquire("owner", "generation", 0).finish(false);
});

test("completion cancels the deadline, and deployment leases cannot be expired during Google writes", async () => {
  const guard = new AccountOperations(10);
  const lease = guard.acquire("owner", "preparation", 0);
  let signal!: AbortSignal;
  assert.equal(await lease.run(async (abort) => { signal = abort; return "prepared"; }), "prepared");
  lease.finish(true);
  await new Promise((resolve) => setTimeout(resolve, 15));
  assert.equal(signal.aborted, false);
  const deployment = guard.acquire("owner", "deployment", 0);
  await assert.rejects(deployment.run(async () => "unsafe"), /Do not time out/);
  assert.throws(() => guard.acquire("owner", "generation", 0), /deployment.*still running/);
  deployment.finish(false);
  guard.acquire("owner", "generation", 0).finish(false);
});

test("recovery windows get a fresh signal without releasing the original account lock", async () => {
  const guard = new AccountOperations(10);
  const lease = guard.acquire("recovery-owner", "generation");
  let oldSignal!: AbortSignal;
  await assert.rejects(lease.run(async signal => {
    oldSignal = signal;
    return new Promise<string>(() => {});
  }), /timed out/);
  assert.equal(oldSignal.aborted, true);
  assert.throws(() => guard.acquire("recovery-owner", "generation"), /still running/);
  assert.equal(await lease.run(async signal => {
    assert.equal(signal.aborted, false);
    return "finished from checkpoint";
  }), "finished from checkpoint");
  lease.finish(true);
});
