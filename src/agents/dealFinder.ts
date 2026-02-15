// ============================================
// Deal Finder Agent — 2-Part Discovery + Research Pipeline
// ============================================
//
// New pipeline:
//   Part 1 — Deal Discovery:
//     [1/4] Fetch ~100 binary markets → store in DB
//     [2/4] Quality filter (vol ≥ $5k, liq ≥ $10k)
//     [3/4] Fetch order book data
//     [4/4] LLM filter — pick ONLY information-driven deals
//
//   Part 2 — Deal Research:
//     Research each selected deal via Tavily web search
//     LLM makes informed decision based on research
//     Return ranked, research-backed deals
//

import type {
    BotConfig,
    MarketAnalysis,
    ScoredDeal,
    DealFinderResult,
    LeaderboardEntry,
} from "../types.js";
import { getActiveMarkets, parseOutcomePrices, parseTokenIds } from "../api/gamma.js";
import { getOrderBookSummary } from "../api/clob.js";
import { filterInformationDriven } from "./llmScorer.js";
import { researchDeals } from "./researchAgent.js";
import { discoverFromTopTraders, annotateWithTraderData } from "./topTraderDiscovery.js";
import { upsertMarket, loadDb, saveDb } from "../db/jsonDb.js";

function sleep(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
}

// ============================================
// Feature 1: Binary Market Discovery Pipeline
// ============================================

/**
 * Discover deals from the binary market scanner.
 * Steps: fetch → filter → order books → store in DB → LLM filter → research
 */
export async function discoverAndResearch(config: BotConfig): Promise<DealFinderResult> {
    console.log("\n" + "═".repeat(60));
    console.log("  🔍 POLYMARKET DEAL FINDER v2.0 — Discovery + Research");
    console.log("═".repeat(60));

    // ============================
    // PART 1: DEAL DISCOVERY
    // ============================

    // --- Step 1: Fetch Binary Markets ---
    console.log("\n📡 [1/4] Fetching active binary markets...");
    const allMarkets = await getActiveMarkets(config.marketsToScan);
    console.log(`  Found ${allMarkets.length} binary markets`);

    if (allMarkets.length === 0) {
        console.log("  ❌ No markets found! Check your connection.");
        return emptyResult("market-scan");
    }

    // Update existing markets in DB to keep prices fresh
    const db = loadDb(config);
    let updatedCount = 0;
    for (const m of allMarkets) {
        const existing = db.markets.find(em => em.conditionId === m.conditionId);
        if (existing) {
            upsertMarket(db, m, "market-scan");
            updatedCount++;
        }
    }
    if (updatedCount > 0) {
        saveDb(db);
        console.log(`  💾 Updated prices for ${updatedCount} existing markets in DB`);
    }

    // --- Step 2: Quality Filter ---
    console.log("\n🔬 [2/4] Filtering for quality markets...");
    const qualityMarkets = allMarkets.filter((m) => {
        const vol = m.volume24hr || 0;
        const liq = m.liquidityNum || 0;
        return vol >= config.minVolume24h && liq >= config.minLiquidity;
    });
    console.log(
        `  ${qualityMarkets.length}/${allMarkets.length} pass quality filters` +
        ` (min vol: $${config.minVolume24h.toLocaleString()}, min liq: $${config.minLiquidity.toLocaleString()})`
    );

    const marketsToAnalyze = qualityMarkets.length > 0
        ? qualityMarkets
        : allMarkets.slice(0, 15);

    if (qualityMarkets.length === 0) {
        console.log("  ⚠️  No markets pass filters — analyzing top 15 by volume");
    }

    // --- Step 3: Fetch Order Books ---
    console.log("\n📊 [3/4] Fetching order book data...");
    const analyses: MarketAnalysis[] = [];

    for (const market of marketsToAnalyze) {
        const tokenIds = parseTokenIds(market);
        let orderBook = null;

        if (tokenIds) {
            orderBook = await getOrderBookSummary(tokenIds[0]);
            await sleep(200);
        }

        analyses.push({
            market,
            orderBook,
            topTraderOverlap: 0,
            topTraderBias: "None",
            source: "market-scan",
        });
    }
    console.log(
        `  Got order book data for ${analyses.filter((a) => a.orderBook).length}/${analyses.length} markets`
    );

    // --- Step 4: LLM Filter — Pick Information-Driven Deals ---
    console.log("\n🤖 [4/4] Filtering for information-driven deals with AI...");

    if (!config.openrouterApiKey) {
        console.warn("  ⚠️  No OPENROUTER_API_KEY — skipping LLM filter");
    }

    // Only send top 20 by volume to LLM, but FIRST filter for high reward potential (20c - 80c)
    // This removes saturated markets (>80c) and junk (<20c) before we waste LLM tokens.
    const candidates = analyses
        .filter(a => {
            const prices = parseOutcomePrices(a.market);
            return prices.yes >= 0.20 && prices.yes <= 0.80;
        })
        .sort((a, b) => (b.market.volume24hr || 0) - (a.market.volume24hr || 0))
        .slice(0, 20);

    if (candidates.length === 0) {
        console.log("  ⚠️  No deals in 20¢-80¢ range found. Widening search to 10¢-90¢...");
        // Fallback to wider range if strict high-reward search fails
        const fallbackCandidates = analyses
            .filter(a => {
                const prices = parseOutcomePrices(a.market);
                return prices.yes >= 0.10 && prices.yes <= 0.90;
            })
            .sort((a, b) => (b.market.volume24hr || 0) - (a.market.volume24hr || 0))
            .slice(0, 20);

        candidates.push(...fallbackCandidates);
    }

    const { filtered: informationDriven, notes } = await filterInformationDriven(candidates, config);

    // Update DB with information-driven status for existing markets
    for (const deal of informationDriven) {
        const note = notes.get(deal.market.conditionId) || null;
        const dbMarket = db.markets.find((m) => m.conditionId === deal.market.conditionId);
        if (dbMarket) {
            dbMarket.isInformationDriven = true;
            dbMarket.informationNote = note;
        }
    }
    saveDb(db);

    console.log(`\n  📋 ${informationDriven.length} information-driven deals selected for research`);

    // ============================
    // PART 2: DEAL RESEARCH
    // ============================

    console.log("\n" + "═".repeat(60));
    console.log("  🔬 RESEARCH PHASE — Web Search + LLM Analysis");
    console.log("═".repeat(60));

    const scoredDeals = await researchDeals(informationDriven, config);

    // PART 3: PERSIST BEST BETS
    // ============================
    console.log("\n💾 [3/4] Saving best bets to Discovery Feed...");
    for (const deal of scoredDeals) {
        upsertMarket(db, deal.market, "market-scan");
        // Update with research result and LLM status
        const dbMarket = db.markets.find((m) => m.conditionId === deal.market.conditionId);
        if (dbMarket) {
            dbMarket.isInformationDriven = true;
            dbMarket.researchResult = deal.researchResult || null;
            dbMarket.informationNote = deal.llmReasoning;
        }
    }
    saveDb(db);

    // Print results
    printResults(scoredDeals);

    return {
        timestamp: new Date().toISOString(),
        marketsScanned: allMarkets.length,
        dealsFound: scoredDeals.length,
        topDeals: scoredDeals,
        topTraders: [],
        source: "market-scan",
    };
}

// ============================================
// Feature 2: Top Trader Discovery + Research
// ============================================

/**
 * Discover deals from top traders + run same research pipeline.
 */
export async function discoverFromTradersAndResearch(config: BotConfig): Promise<DealFinderResult> {
    console.log("\n" + "═".repeat(60));
    console.log("  🏆 TOP TRADER DEAL FINDER — Leaderboard + Research");
    console.log("═".repeat(60));

    // First get market-scan condition IDs so we can find NEW ones from traders
    const db = loadDb(config);
    const existingIds = new Set(
        db.markets
            .filter((m) => m.source === "market-scan" || m.source === "both")
            .map((m) => m.conditionId)
    );

    const traderResult = await discoverFromTopTraders(config, existingIds);

    if (traderResult.markets.length === 0) {
        console.log("\n  📭 No new unique markets from top traders");
        console.log("  💡 All top trader positions overlap with market scanner results");
        return {
            timestamp: new Date().toISOString(),
            marketsScanned: 0,
            dealsFound: 0,
            topDeals: [],
            topTraders: traderResult.traders,
            source: "top-trader",
        };
    }

    // Update existing trader markets in DB
    let updatedTraderCount = 0;
    for (const analysis of traderResult.markets) {
        const existing = db.markets.find(em => em.conditionId === analysis.market.conditionId);
        if (existing) {
            upsertMarket(db, analysis.market, "top-trader");
            updatedTraderCount++;
        }
    }
    if (updatedTraderCount > 0) {
        saveDb(db);
        console.log(`  💾 Updated prices for ${updatedTraderCount} existing trader markets in DB`);
    }

    // LLM filter for information-driven deals
    console.log("\n🤖 Filtering top-trader deals for information-driven markets...");
    const { filtered: informationDriven, notes } = await filterInformationDriven(
        traderResult.markets,
        config
    );

    console.log(`  📋 ${informationDriven.length} information-driven deals from traders`);

    // Research phase
    console.log("\n" + "═".repeat(60));
    console.log("  🔬 RESEARCH PHASE — Web Search + LLM Analysis");
    console.log("═".repeat(60));

    const scoredDeals = await researchDeals(informationDriven, config);

    // Save top trader deals to DB
    console.log("\n💾 Saving vetted trader deals to Discovery Feed...");
    for (const deal of scoredDeals) {
        upsertMarket(db, deal.market, "top-trader");
        const dbMarket = db.markets.find((m) => m.conditionId === deal.market.conditionId);
        if (dbMarket) {
            dbMarket.isInformationDriven = true;
            dbMarket.researchResult = deal.researchResult || null;
            dbMarket.informationNote = deal.llmReasoning;
        }
    }
    saveDb(db);

    printResults(scoredDeals);

    return {
        timestamp: new Date().toISOString(),
        marketsScanned: traderResult.markets.length,
        dealsFound: scoredDeals.length,
        topDeals: scoredDeals,
        topTraders: traderResult.traders,
        source: "top-trader",
    };
}

// ============================================
// Combined: Both Sources
// ============================================

/**
 * Full pipeline: market scanner + top traders → merge → research → invest.
 */
export async function fullDiscoveryPipeline(config: BotConfig): Promise<DealFinderResult> {
    // --- Source 1: Market Scanner ---
    const marketResult = await discoverAndResearch(config);

    // --- Source 2: Top Traders ---
    const traderResult = await discoverFromTradersAndResearch(config);

    // --- Merge Results ---
    const allDeals = [...marketResult.topDeals, ...traderResult.topDeals];

    // Dedup by conditionId, keep highest scored
    const seen = new Map<string, ScoredDeal>();
    for (const deal of allDeals) {
        const key = deal.market.conditionId;
        if (!seen.has(key) || (seen.get(key)!.score < deal.score)) {
            seen.set(key, deal);
        }
    }

    const mergedDeals = [...seen.values()]
        .sort((a, b) => b.score - a.score)
        .map((d, i) => ({ ...d, rank: i + 1 }));

    console.log("\n" + "═".repeat(60));
    console.log(`  📊 COMBINED RESULTS: ${mergedDeals.length} research-backed deals`);
    console.log(`     ${marketResult.topDeals.length} from market scanner + ${traderResult.topDeals.length} from top traders`);
    console.log("═".repeat(60));

    printResults(mergedDeals);

    // Update scan stats in DB
    const db = loadDb(config);
    db.stats.totalScans++;
    db.stats.lastScanAt = new Date().toISOString();
    saveDb(db);

    return {
        timestamp: new Date().toISOString(),
        marketsScanned: marketResult.marketsScanned + traderResult.marketsScanned,
        dealsFound: mergedDeals.length,
        topDeals: mergedDeals,
        topTraders: traderResult.topTraders,
        source: "combined",
    };
}

// ============================================
// Legacy: findDeals (backwards compatible)
// ============================================

/**
 * Legacy entry point — now runs the new pipeline.
 */
export async function findDeals(config: BotConfig): Promise<DealFinderResult> {
    return discoverAndResearch(config);
}

// ============================================
// Helpers
// ============================================

function printResults(deals: ScoredDeal[]) {
    if (deals.length === 0) {
        console.log("\n  📭 No research-backed deals found");
        return;
    }

    console.log("\n" + "═".repeat(60));
    console.log("  📋 RESEARCH-BACKED DEALS");
    console.log("═".repeat(60));

    for (const deal of deals.slice(0, 10)) {
        const prices = parseOutcomePrices(deal.market);
        console.log(
            `\n  #${deal.rank} | Score: ${deal.score}/100 | Confidence: ${deal.confidence}`
        );
        console.log(`  📌 ${deal.market.question}`);
        console.log(
            `  💰 Yes: ${(prices.yes * 100).toFixed(1)}¢ | No: ${(prices.no * 100).toFixed(1)}¢`
        );
        console.log(
            `  📊 Vol: $${(deal.market.volume24hr || 0).toLocaleString()} | Liq: $${(deal.market.liquidityNum || 0).toLocaleString()}`
        );
        if (deal.topTraderOverlap > 0) {
            console.log(
                `  🏆 ${deal.topTraderOverlap} top traders | Bias: ${deal.topTraderBias}`
            );
        }
        console.log(
            `  🎯 Recommendation: ${deal.recommendedOutcome} (${deal.confidence})`
        );
        if (deal.llmReasoning) {
            console.log(`  💡 ${deal.llmReasoning}`);
        }
        if (deal.researchResult && deal.researchResult.sources.length > 0) {
            console.log(`  📰 Sources: ${deal.researchResult.sources.length} web articles researched`);
            for (const src of deal.researchResult.sources.slice(0, 2)) {
                console.log(`     → ${src.title.slice(0, 60)}`);
            }
        }
    }

    console.log("\n" + "═".repeat(60));
}

function emptyResult(source: "market-scan" | "top-trader" | "combined"): DealFinderResult {
    return {
        timestamp: new Date().toISOString(),
        marketsScanned: 0,
        dealsFound: 0,
        topDeals: [],
        topTraders: [],
        source,
    };
}
