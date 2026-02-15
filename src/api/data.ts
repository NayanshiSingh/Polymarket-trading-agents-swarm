// ============================================
// Data API Client — Leaderboard & Trader Tracking
// ============================================

import axios from "axios";
import type {
    LeaderboardEntry,
    TraderPosition,
    TraderActivity,
} from "../types.js";

const DATA_API = "https://data-api.polymarket.com";

/**
 * Get top traders from the Polymarket leaderboard.
 */
export async function getLeaderboard(
    limit: number = 10,
    category: string = "OVERALL",
    timePeriod: string = "ALL"
): Promise<LeaderboardEntry[]> {
    try {
        const response = await axios.get(`${DATA_API}/v1/leaderboard`, {
            params: {
                limit,
                category,
                timePeriod,
                orderBy: "PNL",
            },
        });

        const data = response.data;
        // The leaderboard API may return different shapes — normalize
        const entries = Array.isArray(data) ? data : data?.leaderboard || data?.data || [];

        return entries.map((entry: any, index: number) => ({
            address: entry.proxyWallet || entry.address || entry.wallet || entry.user || "",
            rank: parseInt(entry.rank) || index + 1,
            displayName:
                entry.userName ||
                entry.displayName ||
                entry.name ||
                entry.pseudonym ||
                (entry.proxyWallet || "").slice(0, 10) + "...",
            pnl: parseFloat(entry.pnl || entry.profit || "0"),
            volume: parseFloat(entry.vol || entry.volume || entry.totalVolume || "0"),
            positions: parseInt(entry.positions || entry.numPositions || "0"),
            marketsTraded: parseInt(
                entry.marketsTraded || entry.numMarkets || "0"
            ),
        }));
    } catch (error: any) {
        console.error(
            "❌ Error fetching leaderboard:",
            error?.response?.status,
            error?.response?.data || error.message
        );
        return [];
    }
}

/**
 * Get a trader's public profile name.
 */
export async function getProfileName(
    walletAddress: string
): Promise<string> {
    try {
        const response = await axios.get(
            `https://gamma-api.polymarket.com/public-profile`,
            { params: { address: walletAddress } }
        );
        const profile = response.data;
        return (
            profile?.name ||
            profile?.pseudonym ||
            walletAddress.slice(0, 10) + "..."
        );
    } catch {
        return walletAddress.slice(0, 10) + "...";
    }
}

/**
 * Get a trader's current open positions.
 */
export async function getTraderPositions(
    walletAddress: string
): Promise<TraderPosition[]> {
    try {
        const response = await axios.get(`${DATA_API}/positions`, {
            params: { user: walletAddress, sizeThreshold: 0 },
        });

        const positions = response.data;
        if (!Array.isArray(positions)) return [];

        return positions.map((p: any) => ({
            conditionId: p.conditionId || "",
            title: p.title || p.question || "Unknown",
            outcome: p.outcome || (p.outcomeIndex === 0 ? "Yes" : "No"),
            outcomeIndex: parseInt(p.outcomeIndex || "0"),
            size: parseFloat(p.size || "0"),
            avgPrice: parseFloat(p.avgPrice || p.price || "0"),
            curPrice: parseFloat(p.curPrice || p.currentPrice || "0"),
            asset: p.asset || p.tokenId || "",
            initialValue: parseFloat(p.initialValue || "0"),
            currentValue: parseFloat(p.currentValue || "0"),
            percentPnl: parseFloat(p.percentPnl || "0"),
        }));
    } catch (error: any) {
        console.error(
            `❌ Error fetching positions for ${walletAddress.slice(0, 10)}:`,
            error?.response?.status || error.message
        );
        return [];
    }
}

/**
 * Get a trader's recent activity (trades).
 * Returns only BUY trades.
 */
export async function getTraderActivity(
    walletAddress: string,
    limit: number = 20
): Promise<TraderActivity[]> {
    try {
        const response = await axios.get(`${DATA_API}/activity`, {
            params: { user: walletAddress, limit },
        });

        const activities = response.data;
        if (!Array.isArray(activities)) return [];

        return activities
            .filter(
                (a: any) => a.type === "TRADE" && a.side === "BUY"
            )
            .map((a: any) => ({
                type: a.type,
                title: a.title || "Unknown",
                outcome: a.outcome || "Unknown",
                outcomeIndex: parseInt(a.outcomeIndex || "0"),
                side: a.side,
                size: parseFloat(a.size || "0"),
                price: parseFloat(a.price || "0"),
                timestamp: a.timestamp || a.createdAt || "",
                conditionId: a.conditionId || "",
                asset: a.asset || "",
            }));
    } catch (error: any) {
        console.error(
            `❌ Error fetching activity for ${walletAddress.slice(0, 10)}:`,
            error?.response?.status || error.message
        );
        return [];
    }
}
