// ============================================
// Retry Utility — Exponential Backoff for API Calls
// ============================================
//
// Wraps any async function with smart retry logic:
//   - Exponential backoff (1s → 2s → 4s → 8s)
//   - Handles HTTP 429 (rate limit) specifically
//   - Configurable max retries
//   - Jitter to avoid thundering herd
//

import axios from "axios";

export interface RetryOptions {
    maxRetries?: number;
    baseDelayMs?: number;
    maxDelayMs?: number;
    onRetry?: (attempt: number, error: any, delayMs: number) => void;
}

const DEFAULT_OPTIONS: Required<RetryOptions> = {
    maxRetries: 3,
    baseDelayMs: 1000,
    maxDelayMs: 15000,
    onRetry: () => { },
};

/**
 * Retry an async function with exponential backoff.
 */
export async function withRetry<T>(
    fn: () => Promise<T>,
    options?: RetryOptions
): Promise<T> {
    const opts = { ...DEFAULT_OPTIONS, ...options };

    for (let attempt = 0; attempt <= opts.maxRetries; attempt++) {
        try {
            return await fn();
        } catch (error: any) {
            const isLast = attempt === opts.maxRetries;
            const status = error?.response?.status;

            // Don't retry on client errors (except 429 rate limit & 408 timeout)
            if (status && status >= 400 && status < 500 && status !== 429 && status !== 408) {
                throw error;
            }

            if (isLast) throw error;

            // Calculate delay with exponential backoff + jitter
            let delay = opts.baseDelayMs * Math.pow(2, attempt);

            // If rate limited, check Retry-After header
            if (status === 429) {
                const retryAfter = error.response?.headers?.["retry-after"];
                if (retryAfter) {
                    delay = Math.max(delay, parseInt(retryAfter) * 1000);
                }
            }

            // Add jitter (±25%)
            delay = delay * (0.75 + Math.random() * 0.5);
            delay = Math.min(delay, opts.maxDelayMs);

            opts.onRetry(attempt + 1, error, delay);

            await new Promise((r) => setTimeout(r, delay));
        }
    }

    // Unreachable, but TypeScript needs it
    throw new Error("Retry exhausted");
}

/**
 * Create a retry-enabled axios instance.
 */
export function createRetryAxios(options?: RetryOptions) {
    const instance = axios.create();

    const originalGet = instance.get.bind(instance);
    const originalPost = instance.post.bind(instance);

    instance.get = (url: string, config?: any) =>
        withRetry(() => originalGet(url, config), {
            ...options,
            onRetry: (attempt, error, delay) => {
                const status = error?.response?.status || "?";
                console.log(`  🔄 Retry ${attempt} for GET ${url.split("?")[0]} (${status}, wait ${(delay / 1000).toFixed(1)}s)`);
            },
        }) as any;

    instance.post = (url: string, data?: any, config?: any) =>
        withRetry(() => originalPost(url, data, config), {
            ...options,
            onRetry: (attempt, error, delay) => {
                const status = error?.response?.status || "?";
                console.log(`  🔄 Retry ${attempt} for POST ${url.split("?")[0]} (${status}, wait ${(delay / 1000).toFixed(1)}s)`);
            },
        }) as any;

    return instance;
}
