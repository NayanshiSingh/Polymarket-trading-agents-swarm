// ============================================
// CLOB API Client — Order Book & Pricing
// ============================================

import { withRetry } from "../utils/retry.js";
import axios from "axios";
import type { OrderBook, OrderBookSummary } from "../types.js";

const CLOB_API = "https://clob.polymarket.com";

const retryOpts = {
    maxRetries: 3,
    baseDelayMs: 800,
    onRetry: (attempt: number, error: any, delay: number) => {
        const status = error?.response?.status || "?";
        console.log(`  🔄 Retry ${attempt} (${status}) — waiting ${(delay / 1000).toFixed(1)}s`);
    },
};

/**
 * Fetch the order book for a given token ID.
 */
export async function getOrderBook(
    tokenId: string
): Promise<OrderBook | null> {
    try {
        const response = await withRetry(
            () => axios.get(`${CLOB_API}/book`, { params: { token_id: tokenId } }),
            retryOpts
        );
        return response.data;
    } catch (error: any) {
        console.error(
            `❌ Error fetching order book for ${tokenId.slice(0, 15)}...:`,
            error?.response?.status || error.message
        );
        return null;
    }
}

/**
 * Get the midpoint price for a token.
 */
export async function getMidpoint(
    tokenId: string
): Promise<number | null> {
    try {
        const response = await withRetry(
            () => axios.get(`${CLOB_API}/midpoint`, { params: { token_id: tokenId } }),
            retryOpts
        );
        return parseFloat(response.data?.mid || "0");
    } catch (error: any) {
        console.error(
            `❌ Error fetching midpoint for ${tokenId.slice(0, 15)}...:`,
            error?.response?.status || error.message
        );
        return null;
    }
}

/**
 * Get the bid-ask spread for a token.
 */
export async function getSpread(
    tokenId: string
): Promise<number | null> {
    try {
        const response = await withRetry(
            () => axios.get(`${CLOB_API}/spread`, { params: { token_id: tokenId } }),
            retryOpts
        );
        return parseFloat(response.data?.spread || "0");
    } catch (error: any) {
        console.error(
            `❌ Error fetching spread for ${tokenId.slice(0, 15)}...:`,
            error?.response?.status || error.message
        );
        return null;
    }
}

/**
 * Get the current price for a specific side (BUY or SELL).
 */
export async function getPrice(
    tokenId: string,
    side: "BUY" | "SELL"
): Promise<number | null> {
    try {
        const response = await withRetry(
            () => axios.get(`${CLOB_API}/price`, { params: { token_id: tokenId, side } }),
            retryOpts
        );
        return parseFloat(response.data?.price || "0");
    } catch {
        return null;
    }
}

/**
 * Get a full summary of order book data for a token.
 */
export async function getOrderBookSummary(
    tokenId: string
): Promise<OrderBookSummary | null> {
    try {
        const book = await getOrderBook(tokenId);
        if (!book) return null;

        const bids = book.bids || [];
        const asks = book.asks || [];

        const sortedBids = [...bids].sort(
            (a, b) => parseFloat(b.price) - parseFloat(a.price)
        );
        const sortedAsks = [...asks].sort(
            (a, b) => parseFloat(a.price) - parseFloat(b.price)
        );

        const bestBid =
            sortedBids.length > 0 ? parseFloat(sortedBids[0].price) : 0;
        const bestAsk =
            sortedAsks.length > 0 ? parseFloat(sortedAsks[0].price) : 1;

        const midpoint = (bestBid + bestAsk) / 2;
        const spread = bestAsk - bestBid;

        const bidDepth = bids.reduce(
            (sum, b) => sum + parseFloat(b.size), 0
        );
        const askDepth = asks.reduce(
            (sum, a) => sum + parseFloat(a.size), 0
        );

        return {
            tokenId,
            midpoint,
            bestBid,
            bestAsk,
            spread,
            bidDepth,
            askDepth,
        };
    } catch (error) {
        console.error(`❌ Error computing order book summary:`, error);
        return null;
    }
}
