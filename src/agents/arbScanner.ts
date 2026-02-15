// ============================================
// Arbitrage Scanner — Sum-to-One Mispricing Detection
// ============================================
//
// In binary markets, YES + NO must settle to $1.00.
// If YES_price + NO_price < $0.98 (after fees), buying both = guaranteed profit.
// If YES_price + NO_price > $1.02, there's a pricing anomaly.
//
// This scanner finds these opportunities across all active markets.
//

import { getActiveMarkets, parseOutcomePrices, parseTokenIds } from "../api/gamma.js";
import { getOrderBookSummary, getMidpoint } from "../api/clob.js";
import type { GammaMarket, OrderBookSummary } from "../types.js";

const POLYMARKET_FEE = 0.02; // 2% approximate total fees

export interface ArbOpportunity {
    market: GammaMarket;
    yesPrice: number;
    noPrice: number;
    sumPrice: number;          // YES + NO
    gap: number;               // 1.0 - sumPrice (positive = arb exists)
    profitPerDollar: number;   // net profit after fees per $1 invested
    profitPercent: number;     // percentage return
    type: "underpriced" | "overpriced" | "none";
    yesMidpoint: number | null;
    noMidpoint: number | null;
    yesOrderBook: OrderBookSummary | null;
    noOrderBook: OrderBookSummary | null;
    investmentNeeded: number;  // $ to capture the arb
    expectedProfit: number;    // $ profit on investmentNeeded
    confidence: "high" | "medium" | "low";
    timestamp: string;
}

export interface ArbScanResult {
    timestamp: string;
    marketsScanned: number;
    opportunitiesFound: number;
    opportunities: ArbOpportunity[];
    totalPotentialProfit: number;
}

/**
 * Scan all active markets for sum-to-one arbitrage opportunities.
 */
export async function scanForArbitrage(
    limit: number = 50,
    minGap: number = 0.01 // minimum 1% gap to be interesting
): Promise<ArbScanResult> {
    console.log("\n" + "═".repeat(60));
    console.log("  ⚡ ARBITRAGE SCANNER — Sum-to-One Analysis");
    console.log("═".repeat(60));

    // Step 1: Fetch markets
    console.log("\n📡 Fetching active binary markets...");
    const markets = await getActiveMarkets(limit);
    console.log(`  Found ${markets.length} binary markets`);

    const opportunities: ArbOpportunity[] = [];

    // Step 2: Analyze each market
    console.log("\n🔍 Analyzing price sums...\n");

    for (let i = 0; i < markets.length; i++) {
        const market = markets[i];
        const prices = parseOutcomePrices(market);
        const tokenIds = parseTokenIds(market);

        if (!tokenIds) continue;

        // Get live midpoints from CLOB for accurate pricing
        let yesMid: number | null = null;
        let noMid: number | null = null;

        try {
            yesMid = await getMidpoint(tokenIds[0]);
            noMid = await getMidpoint(tokenIds[1]);
        } catch {
            // fallback to Gamma prices
        }

        const yesPrice = yesMid || prices.yes;
        const noPrice = noMid || prices.no;
        const sumPrice = yesPrice + noPrice;
        const gap = 1.0 - sumPrice;

        // Determine opportunity type
        let type: ArbOpportunity["type"] = "none";
        if (gap > minGap) {
            type = "underpriced"; // Buy both → guaranteed profit
        } else if (gap < -minGap) {
            type = "overpriced"; // Market is overpriced (seller opportunity)
        }

        if (type !== "none") {
            // Fetch order books for depth analysis
            let yesOB: OrderBookSummary | null = null;
            let noOB: OrderBookSummary | null = null;

            try {
                yesOB = await getOrderBookSummary(tokenIds[0]);
                await new Promise((r) => setTimeout(r, 150));
                noOB = await getOrderBookSummary(tokenIds[1]);
            } catch { /* skip */ }

            const profitPerDollar = Math.abs(gap) - POLYMARKET_FEE;
            const profitPercent = profitPerDollar * 100;
            const investmentNeeded = 100; // base $100 investment
            const expectedProfit = investmentNeeded * profitPerDollar;

            // Confidence based on liquidity and spread
            const minDepth = Math.min(
                yesOB?.bidDepth || 0,
                noOB?.bidDepth || 0
            );
            const maxSpread = Math.max(
                yesOB?.spread || 1,
                noOB?.spread || 1
            );

            let confidence: ArbOpportunity["confidence"] = "low";
            if (minDepth > 10000 && maxSpread < 0.03 && profitPercent > 1) {
                confidence = "high";
            } else if (minDepth > 1000 && maxSpread < 0.05) {
                confidence = "medium";
            }

            const icon = type === "underpriced" ? "🟢" : "🔴";
            const confIcon = confidence === "high" ? "⭐" : confidence === "medium" ? "✓" : "?";

            console.log(
                `  ${icon} ${confIcon} ${market.question.slice(0, 45)}`
            );
            console.log(
                `     YES: ${(yesPrice * 100).toFixed(1)}¢ + NO: ${(noPrice * 100).toFixed(1)}¢ = ${(sumPrice * 100).toFixed(1)}¢ | ` +
                `Gap: ${(gap * 100).toFixed(2)}¢ | ` +
                `Net: ${profitPercent > 0 ? "+" : ""}${profitPercent.toFixed(2)}%`
            );

            opportunities.push({
                market,
                yesPrice,
                noPrice,
                sumPrice,
                gap,
                profitPerDollar,
                profitPercent,
                type,
                yesMidpoint: yesMid,
                noMidpoint: noMid,
                yesOrderBook: yesOB,
                noOrderBook: noOB,
                investmentNeeded,
                expectedProfit,
                confidence,
                timestamp: new Date().toISOString(),
            });
        }

        // Rate limit
        await new Promise((r) => setTimeout(r, 200));
    }

    // Sort by profit potential
    opportunities.sort((a, b) => b.profitPercent - a.profitPercent);

    // Summary
    const totalProfit = opportunities
        .filter((o) => o.profitPercent > 0)
        .reduce((sum, o) => sum + o.expectedProfit, 0);

    console.log("\n" + "═".repeat(60));

    if (opportunities.length === 0) {
        console.log("  📭 No arbitrage opportunities found");
        console.log("  Markets are efficiently priced right now.");
    } else {
        console.log(`  ⚡ Found ${opportunities.length} opportunities`);

        const profitable = opportunities.filter((o) => o.profitPercent > 0);
        if (profitable.length > 0) {
            console.log(`  💰 ${profitable.length} are profitable after fees`);
            console.log(`  📊 Total potential profit: $${totalProfit.toFixed(2)} (per $100/trade)`);

            console.log("\n  ── TOP OPPORTUNITIES ──");
            for (const opp of profitable.slice(0, 5)) {
                const confBadge = opp.confidence === "high" ? "⭐ HIGH" : opp.confidence === "medium" ? "✓ MED" : "? LOW";
                console.log(
                    `  [${confBadge}] ${opp.market.question.slice(0, 40)}`
                );
                console.log(
                    `    YES ${(opp.yesPrice * 100).toFixed(1)}¢ + NO ${(opp.noPrice * 100).toFixed(1)}¢ = ${(opp.sumPrice * 100).toFixed(1)}¢ → +${opp.profitPercent.toFixed(2)}% net`
                );
            }
        }

        const overpriced = opportunities.filter((o) => o.type === "overpriced");
        if (overpriced.length > 0) {
            console.log(`\n  ⚠️  ${overpriced.length} markets are overpriced (YES+NO > $1.02)`);
        }
    }

    console.log("═".repeat(60));

    return {
        timestamp: new Date().toISOString(),
        marketsScanned: markets.length,
        opportunitiesFound: opportunities.length,
        opportunities,
        totalPotentialProfit: totalProfit,
    };
}
