// ============================================
// Gamma API Client — Market & Event Discovery
// ============================================

import axios from "axios";
import type { GammaMarket, GammaEvent } from "../types.js";

const GAMMA_API = "https://gamma-api.polymarket.com";

/**
 * Fetch active binary markets sorted by 24h volume.
 * Only returns markets with exactly 2 outcomes (Yes/No).
 */
export async function getActiveMarkets(
    limit: number = 50,
    sortBy: string = "volume24hr"
): Promise<GammaMarket[]> {
    try {
        const response = await axios.get(`${GAMMA_API}/markets`, {
            params: {
                limit,
                active: true,
                closed: false,
                order: sortBy,
                ascending: false,
            },
        });

        const markets: GammaMarket[] = response.data;

        // Filter for binary-only (Yes/No) markets
        return markets.filter((m) => {
            try {
                const outcomes = JSON.parse(m.outcomes || "[]");
                return outcomes.length === 2;
            } catch {
                return false;
            }
        });
    } catch (error) {
        console.error("❌ Error fetching markets from Gamma API:", error);
        return [];
    }
}

/**
 * Fetch a single market by its condition ID or slug.
 */
export async function getMarketBySlug(
    slug: string
): Promise<GammaMarket | null> {
    try {
        const response = await axios.get(`${GAMMA_API}/markets`, {
            params: { slug },
        });
        const markets = response.data;
        return markets.length > 0 ? markets[0] : null;
    } catch (error) {
        console.error(`❌ Error fetching market ${slug}:`, error);
        return null;
    }
}

/**
 * Fetch active events with their markets.
 */
export async function getEvents(
    limit: number = 20
): Promise<GammaEvent[]> {
    try {
        const response = await axios.get(`${GAMMA_API}/events`, {
            params: {
                limit,
                active: true,
                closed: false,
                order: "volume24hr",
                ascending: false,
            },
        });
        return response.data;
    } catch (error) {
        console.error("❌ Error fetching events from Gamma API:", error);
        return [];
    }
}

/**
 * Parse the outcome prices from a market.
 * Returns { yes: number, no: number }
 */
export function parseOutcomePrices(market: GammaMarket): {
    yes: number;
    no: number;
} {
    try {
        const prices = JSON.parse(market.outcomePrices || "[0.5, 0.5]");
        return {
            yes: parseFloat(prices[0]) || 0.5,
            no: parseFloat(prices[1]) || 0.5,
        };
    } catch {
        return { yes: 0.5, no: 0.5 };
    }
}

/**
 * Parse the CLOB token IDs for a market.
 * Returns [yesTokenId, noTokenId]
 */
export function parseTokenIds(market: GammaMarket): [string, string] | null {
    try {
        const ids = JSON.parse(market.clobTokenIds || "[]");
        if (ids.length >= 2) {
            return [ids[0], ids[1]];
        }
        return null;
    } catch {
        return null;
    }
}
