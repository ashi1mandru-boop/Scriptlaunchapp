type Kind = "generation" | "preparation" | "deployment";
const HOUR = 3_600_000;
const MAX_COMPUTE_TIME = 15 * 60_000;

export class OperationError extends Error {
  constructor(public status: number, public code: string, message: string, public retryAfterSeconds?: number) {
    super(message);
  }
}

// One account may have one operation at a time. Failed operations do not consume
// its successful-generation allowance. Never expire a lease during a Google write.
export class AccountOperations {
  private active = new Map<string, { kind: Kind }>();
  private usage = new Map<string, { generation: number; preparation: number; until: number }>();

  constructor(private computeTimeoutMs = MAX_COMPUTE_TIME) {}

  acquire(key: string, kind: Kind, now = Date.now()) {
    const busy = this.active.get(key);
    if (busy) throw new OperationError(409, "operation_in_progress",
      `Another ${busy.kind} is still running for your Google account. Wait for it to finish, then retry. This is not the hourly limit.`, 30);
    for (const [id, item] of this.usage) if (item.until <= now) this.usage.delete(id);
    const quota = this.usage.get(key) ?? { generation: 0, preparation: 0, until: now + HOUR };
    if (kind !== "deployment" && quota[kind] >= 5) {
      const seconds = Math.max(1, Math.ceil((quota.until - now) / 1000));
      throw new OperationError(429, "hourly_limit",
        `You have completed 5 ${kind}s in this hourly window. Try again in ${Math.ceil(seconds / 60)} minute(s). Failed attempts do not count. Your 50-project daily target is separate.`, seconds);
    }
    if (kind !== "deployment") this.usage.set(key, quota);
    const lease = { kind };
    this.active.set(key, lease);
    let finished = false;
    return {
      // Only wrap work BEFORE saving source or writing to Google. Even if an
      // underlying library ignores abort, late results never reach the caller.
      run: async <T>(work: (signal: AbortSignal) => Promise<T>): Promise<T> => {
        if (kind === "deployment") throw new Error("Do not time out a partially completed Google deployment.");
        const controller = new AbortController();
        let timer: ReturnType<typeof setTimeout> | undefined;
        const deadline = new Promise<never>((_, reject) => {
          timer = setTimeout(() => {
            const error = new OperationError(504, "operation_timeout",
              `The ${kind} timed out. No project was saved or deployed by this attempt. Please try again.`);
            reject(error);
            controller.abort(error);
          }, this.computeTimeoutMs);
        });
        try { return await Promise.race([work(controller.signal), deadline]); }
        finally { if (timer) clearTimeout(timer); }
      },
      finish: (success: boolean) => {
        if (finished) return;
        finished = true;
        if (this.active.get(key) !== lease) return;
        this.active.delete(key);
        if (success && kind !== "deployment") quota[kind]++;
      },
    };
  }
}
export const accountOperations = new AccountOperations();
