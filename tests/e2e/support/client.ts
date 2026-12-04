import { apiKeyAuth, CORRELATION_ID_HEADER, createClient, noAuth } from 'spec-driven-test-client';
import type { StageName } from '../../../infra/lib/config/stages';
import type { Target } from './target';

export interface OrdersClientOptions {
    readonly stage: StageName;
    readonly target: Target;
    /** Sent with every request. The service logs it and stores it with an order. */
    readonly correlationId: string;
    /** Send no API key. */
    readonly anonymous?: boolean;
    /** Replaces `fetch` in a test. */
    readonly fetch?: typeof fetch;
}

/** The orders API of a stage, with the typed client of the library, built from what `loadTarget` read. The library refuses every write to `prod`. */
export function ordersClient({ stage, target, correlationId, anonymous = false, fetch }: OrdersClientOptions) {
    return createClient({
        env: stage,
        baseUrls: { ordersService: target.baseUrl },
        auth: anonymous ? noAuth : apiKeyAuth(target.testsKey),
        headers: { [CORRELATION_ID_HEADER]: correlationId },
        ...(fetch && { fetch })
    }).ordersService.v1;
}
