// ============================================
// Top Trader Discovery — Leaderboard-Based Deals
// ============================================
//
// Separate deal discovery source that:
//   1. Fetches top N traders from leaderboard
//   2. Collects all their positions
//   3. Extracts unique binary markets they're trading
//   4. Returns as MarketAnalysis[] for the shared pipeline
//

import type {
    BotConfig,
    MarketAnalysis,
    LeaderboardEntry,
    TraderPosition,
    GammaMarket,
} from "../types.js";
import { getLeaderboard, getTraderPositions } from "../api/data.js";
import { getActiveMarkets, parseOutcomePrices } from "../api/gamma.js";
import { getOrderBookSummary } from "../api/clob.js";

function sleep(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
}

export interface TopTraderResult {
    traders: LeaderboardEntry[];
    markets: MarketAnalysis[];
    totalPositions: number;
}

/**
 * Discover deals from top traders' positions.
 * Returns unique markets that top traders are actively trading.
 */
export async function discoverFromTopTraders(
    config: BotConfig,
    existingConditionIds: Set<string> = new Set()
): Promise<TopTraderResult> {
    console.log(`\n🏆 [Top Trader Discovery] Checking top ${config.topTradersCount} traders...`);

    // --- Step 1: Get Leaderboard ---
    const traders = await getLeaderboard(config.topTradersCount);
    console.log(`  Found ${traders.length} traders on leaderboard`);

    if (traders.length === 0) {
        return { traders: [], markets: [], totalPositions: 0 };
    }

    // --- Step 2: Collect All Positions ---
    const allPositions: TraderPosition[] = [];
    const positionsByCondition = new Map<string, {
        yesCount: number;
        noCount: number;
        totalSize: number;
        positions: TraderPosition[];
    }>();

    for (const trader of traders) {
        const positions = await getTraderPositions(trader.address);
        allPositions.push(...positions);

        for (const pos of positions) {
            const key = pos.conditionId;
            if (!key) continue;

            if (!positionsByCondition.has(key)) {
                positionsByCondition.set(key, {
                    yesCount: 0,
                    noCount: 0,
                    totalSize: 0,
                    positions: [],
                });
            }
            const entry = positionsByCondition.get(key)!;
            if (pos.outcome === "Yes" || pos.outcomeIndex === 0) {
                entry.yesCount++;
            } else {
                entry.noCount++;
            }
            entry.totalSize += pos.size;
            entry.positions.push(pos);
        }

        await sleep(300);
    }

    console.log(`  Collected ${allPositions.length} positions from top traders`);

    // --- Step 3: Find unique markets NOT already discovered ---
    const uniqueConditionIds = [...positionsByCondition.keys()]
        .filter((cid) => !existingConditionIds.has(cid));

    console.log(`  ${uniqueConditionIds.length} unique markets from traders (${existingConditionIds.size} already discovered)`);

    if (uniqueConditionIds.length === 0) {
        // Even if no new markets, annotate existing ones with trader data
        return {
            traders,
            markets: [],
            totalPositions: allPositions.length,
        };
    }

    // --- Step 4: Fetch full market data for new markets ---
    // We need to look these up from the Gamma API
    // Since we can't search by conditionId directly, we'll fetch a large batch
    // and filter by the condition IDs from traders
    console.log(`  Fetching market details for trader positions...`);

    const allGammaMarkets = await getActiveMarkets(200);
    const gammaByCondition = new Map<string, GammaMarket>();
    for (const m of allGammaMarkets) {
        gammaByCondition.set(m.conditionId, m);
    }

    const analyses: MarketAnalysis[] = [];

    for (const conditionId of uniqueConditionIds) {
        const gammaMarket = gammaByCondition.get(conditionId);
        if (!gammaMarket) continue; // Market not found in active markets

        // Quality filter — same as market scanner
        const vol = gammaMarket.volume24hr || 0;
        const liq = gammaMarket.liquidityNum || 0;
        if (vol < config.minVolume24h || liq < config.minLiquidity) continue;

        // Skip extreme prices
        const prices = parseOutcomePrices(gammaMarket);
        if (prices.yes > 0.95 || prices.yes < 0.05) continue;

        const traderData = positionsByCondition.get(conditionId)!;

        // Fetch order book
        let orderBook = null;
        try {
            const tokenIds = JSON.parse(gammaMarket.clobTokenIds || "[]");
            if (tokenIds.length > 0) {
                orderBook = await getOrderBookSummary(tokenIds[0]);
                await sleep(200);
            }
        } catch { /* skip */ }

        analyses.push({
            market: gammaMarket,
            orderBook,
            topTraderOverlap: traderData.yesCount + traderData.noCount,
            topTraderBias: traderData.yesCount >= traderData.noCount ? "Yes" : "No",
            source: "top-trader",
        });
    }

    console.log(`  ✅ Found ${analyses.length} quality markets from top traders`);

    return {
        traders,
        markets: analyses,
        totalPositions: allPositions.length,
    };
}

/**
 * Annotate existing market analyses with top trader data.
 * For markets found in BOTH the market scanner and top traders.
 */
export function annotateWithTraderData(
    analyses: MarketAnalysis[],
    traders: LeaderboardEntry[],
    traderPositions: TraderPosition[]
): void {
    const traderBets = new Map<string, { yesCount: number; noCount: number }>();

    for (const pos of traderPositions) {
        const key = pos.conditionId;
        if (!key) continue;
        if (!traderBets.has(key)) {
            traderBets.set(key, { yesCount: 0, noCount: 0 });
        }
        const entry = traderBets.get(key)!;
        if (pos.outcome === "Yes" || pos.outcomeIndex === 0) {
            entry.yesCount++;
        } else {
            entry.noCount++;
        }
    }

    for (const analysis of analyses) {
        const bet = traderBets.get(analysis.market.conditionId);
        if (bet) {
            analysis.topTraderOverlap = bet.yesCount + bet.noCount;
            analysis.topTraderBias = bet.yesCount >= bet.noCount ? "Yes" : "No";
            if (analysis.source === "market-scan") {
                analysis.source = "both";
            }
        }
    }
}
