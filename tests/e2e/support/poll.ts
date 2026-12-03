export interface PollOptions {
    /** What is waited for, said when it does not happen. */
    readonly what: string;
    readonly timeoutMs?: number;
    readonly intervalMs?: number;
}

/**
 * Calls `attempt` until it answers something other than `undefined`, and fails after the timeout. An attempt that throws counts as not yet, and the last error is the cause of the failure.
 * Use it for anything that happens in its own time, in place of a fixed sleep.
 */
export async function pollUntil<T>(attempt: () => Promise<T | undefined>, { what, timeoutMs = 60_000, intervalMs = 1_000 }: PollOptions): Promise<T> {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
        let failure: unknown;
        try {
            const result = await attempt();
            if (result !== undefined) return result;
        } catch (error) {
            failure = error;
        }
        if (Date.now() + intervalMs > deadline) throw new Error(`Gave up after ${timeoutMs} ms waiting for ${what}.`, { cause: failure });
        await new Promise((resolve) => setTimeout(resolve, intervalMs));
    }
}
