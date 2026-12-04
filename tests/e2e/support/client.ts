import { CORRELATION_ID_HEADER, createClient, noAuth } from 'spec-driven-test-client';

export interface OrdersClientOptions {
    /** Sent with every request. The service logs it and stores it with an order. */
    readonly correlationId: string;
    /** Send no API key. */
    readonly anonymous?: boolean;
    /** Replaces `fetch` in a test. */
    readonly fetch?: typeof fetch;
}

/**
 * The orders API with the typed client of the library, which takes the stage, the base URL and the key from the variables (`environment.ts`).
 * The library refuses every write to `prod`, because this client never asks to allow one.
 */
export function ordersClient({ correlationId, anonymous = false, fetch }: OrdersClientOptions) {
    return createClient({
        headers: { [CORRELATION_ID_HEADER]: correlationId },
        ...(anonymous && { auth: noAuth }),
        ...(fetch && { fetch })
    }).ordersService.v1;
}
