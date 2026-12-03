export interface AcceptedOptions {
    readonly timeoutMs?: number;
    readonly intervalMs?: number;
}

/**
 * For a call that sends the key: repeats it while the answer is a 403. For a while after a new deploy API Gateway accepts a key on some requests and refuses it on others,
 * so one accepted request does not mean that the next one is. A refused request never reaches the service, so repeating a write is safe.
 * After the timeout the last 403 is returned, for the test to fail on. Never use it for a call that is meant to be refused.
 */
export async function untilKeyAccepted<T extends { status: number }>(call: () => PromiseLike<T>, { timeoutMs = 60_000, intervalMs = 1_000 }: AcceptedOptions = {}): Promise<T> {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
        const response = await call();
        if (response.status !== 403 || Date.now() + intervalMs > deadline) return response;
        await new Promise((resolve) => setTimeout(resolve, intervalMs));
    }
}
