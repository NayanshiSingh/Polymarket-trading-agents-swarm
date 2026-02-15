// ============================================
// Demo Wallet — Paper Trading System
// ============================================

import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import type { DemoPosition, WalletState, ScoredDeal, BotConfig, GammaMarket } from "../types.js";
import { getMidpoint } from "../api/clob.js";
import { parseTokenIds, parseOutcomePrices } from "../api/gamma.js";
import { loadDb, saveDb, addTrade, recordPriceSnapshot } from "../db/jsonDb.js";
import { SafetyModule } from "./safety.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const WALLET_PATH = path.join(__dirname, "../../data/wallet.json");

/**
 * Load the wallet from disk, or create a new one.
 * Now also syncs with the JSON DB.
 */
export function loadWallet(config: BotConfig): WalletState {
    // Try loading from DB first
    const db = loadDb(config);
    return db.wallet;
}

/**
 * Save wallet state to disk (both wallet.json and DB).
 */
export function saveWallet(wallet: WalletState, config?: BotConfig): void {
    // Ensure data directory exists
    const dir = path.dirname(WALLET_PATH);
    if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true });
    }
    wallet.lastUpdated = new Date().toISOString();

    // Save to legacy wallet.json
    fs.writeFileSync(WALLET_PATH, JSON.stringify(wallet, null, 2));

    // Also sync to DB if config available
    if (config) {
        const db = loadDb(config);
        db.wallet = wallet;
        saveDb(db);
    }
}

/**
 * Open a paper position on a deal.
 * Records the trade in the JSON DB with deal metadata.
 */
export function openPosition(
    wallet: WalletState,
    deal: ScoredDeal,
    amount: number,
    outcome?: string,
    config?: BotConfig
): DemoPosition | null {
    // 0. Safety Checks
    if (config) {
        const safety = new SafetyModule({
            MAX_ORDER_SIZE_USD: config.maxOrderSizeUsd,
            MAX_TOTAL_EXPOSURE_USD: config.maxTotalExposureUsd,
            MAX_POSITION_SIZE_PER_MARKET: config.maxPositionSizePerMarket,
            MIN_LIQUIDITY_REQUIRED: config.minLiquidityRequired,
            MAX_SPREAD_TOLERANCE: config.maxSpreadTolerance,
        });

        // We need price to check safety.
        // We'll calculate it below, but we need it for validation.
        // Let's hoist price calc.
    }

    // Check cash balance
    if (amount > wallet.currentBalance) {
        console.log(
            `  ❌ Insufficient balance! Have $${wallet.currentBalance.toFixed(2)}, need $${amount.toFixed(2)}`
        );
        return null;
    }

    const betOutcome = outcome || deal.recommendedOutcome || "Yes";
    const prices = parseOutcomePrices(deal.market);
    let entryPrice = betOutcome === "Yes" ? prices.yes : prices.no;
    const tokenIds = parseTokenIds(deal.market);

    // Smart Execution Logic (if config provided)
    if (config) {
        // Determine strategy based on confidence? 
        // For now default to 'mid' or 'passive' to be safe, or 'aggressive' if score > 80
        const strategy = deal.score > 80 ? "aggressive" : "passive";
        // Ensure market has valid prices before suggestion
        if (deal.market.bestAsk < 1 && deal.market.bestBid > 0) {
            const suggested = suggestPrice(deal.market, "BUY", strategy); // We are always buying here
            if (suggested > 0) {
                console.log(`  💡 Smart Execution (${strategy}): Adjusted price ${entryPrice.toFixed(2)} -> ${suggested.toFixed(2)}`);
                entryPrice = suggested;
            }
        }
    }

    if (entryPrice <= 0 || entryPrice >= 1) {
        console.log("  ❌ Invalid entry price, skipping");
        return null;
    }

    // Safety Validation
    if (config) {
        const safety = new SafetyModule({
            MAX_ORDER_SIZE_USD: config.maxOrderSizeUsd,
            MAX_TOTAL_EXPOSURE_USD: config.maxTotalExposureUsd,
            MAX_POSITION_SIZE_PER_MARKET: config.maxPositionSizePerMarket,
            MIN_LIQUIDITY_REQUIRED: config.minLiquidityRequired,
            MAX_SPREAD_TOLERANCE: config.maxSpreadTolerance,
        });

        const validation = safety.validateOrder(
            deal.market,
            "BUY",
            amount,
            entryPrice,
            wallet
        );

        if (!validation.valid) {
            console.log(`  🛡️ Safety Block: ${validation.reason}`);
            return null;
        }
    }

    // Check for existing position — allow adding to it (averaging in)
    const existing = wallet.positions.find(
        (p) =>
            p.conditionId === deal.market.conditionId &&
            p.outcome === betOutcome &&
            p.status === "open"
    );

    if (existing) {
        // ADD TO EXISTING POSITION (average in)
        const newShares = amount / entryPrice;
        const totalAmount = existing.amount + amount;
        const totalShares = existing.shares + newShares;
        const avgEntryPrice = totalAmount / totalShares;

        existing.amount = totalAmount;
        existing.shares = totalShares;
        existing.entryPrice = avgEntryPrice;

        wallet.currentBalance -= amount;

        // Save to DB
        if (config) {
            const db = loadDb(config);
            // Update the trade in DB too
            const dbTrade = db.trades.find(t => t.conditionId === existing.conditionId && t.status === "open");
            if (dbTrade) {
                dbTrade.amount = totalAmount;
                dbTrade.shares = totalShares;
                dbTrade.entryPrice = avgEntryPrice;
            }
            db.wallet = wallet;
            saveDb(db);
        }

        saveWallet(wallet, config);

        console.log(
            `  ✅ Added $${amount.toFixed(2)} to existing position on "${deal.market.question.slice(0, 50)}..." → ${betOutcome} (Total: $${totalAmount.toFixed(2)}, Avg: ${(avgEntryPrice * 100).toFixed(1)}¢)`
        );

        return existing;
    }

    const shares = amount / entryPrice;
    const position: DemoPosition = {
        id: generateId(),
        marketId: deal.market.id,
        conditionId: deal.market.conditionId,
        tokenId: tokenIds ? (betOutcome === "Yes" ? tokenIds[0] : tokenIds[1]) : "",
        question: deal.market.question,
        outcome: betOutcome,
        entryPrice,
        currentPrice: entryPrice,
        amount,
        shares,
        openedAt: new Date().toISOString(),
        status: "open",
        pnl: 0,
        pnlPercent: 0,
    };

    wallet.positions.push(position);
    wallet.currentBalance -= amount;

    // Record in JSON DB
    if (config) {
        const db = loadDb(config);
        addTrade(db, position, deal.score, deal.llmScore, deal.llmReasoning, deal.confidence);
        db.wallet = wallet;
        saveDb(db);
    }

    saveWallet(wallet, config);

    console.log(
        `  ✅ Opened: $${amount.toFixed(2)} on "${deal.market.question.slice(0, 50)}..." → ${betOutcome} @ ${(entryPrice * 100).toFixed(1)}¢`
    );

    return position;
}

/**
 * Close a paper position — sells at current market price.
 */
export function closePosition(
    wallet: WalletState,
    positionId: string,
    config?: BotConfig
): DemoPosition | null {
    const idx = wallet.positions.findIndex((p) => p.id === positionId);
    if (idx === -1) {
        console.log(`  ❌ Position ${positionId} not found`);
        return null;
    }

    const position = wallet.positions[idx];
    const currentValue = position.shares * position.currentPrice;
    const pnl = currentValue - position.amount;

    position.status = "closed";
    position.pnl = pnl;
    position.pnlPercent = (pnl / position.amount) * 100;

    // Move to closed positions
    wallet.positions.splice(idx, 1);
    wallet.closedPositions.push(position);
    wallet.currentBalance += currentValue;

    // Recalculate totals
    recalcTotals(wallet);
    saveWallet(wallet, config);

    // Update DB trade record
    if (config) {
        const db = loadDb(config);
        const trade = db.trades.find((t) => t.id === positionId);
        if (trade) {
            trade.status = "closed";
            trade.closedAt = new Date().toISOString();
            trade.pnl = pnl;
            trade.pnlPercent = position.pnlPercent;
            trade.currentPrice = position.currentPrice;
        }
        db.wallet = wallet;
        saveDb(db);
    }

    const pnlStr = pnl >= 0 ? `+$${pnl.toFixed(2)}` : `-$${Math.abs(pnl).toFixed(2)}`;
    console.log(
        `  📤 Closed: "${position.question.slice(0, 40)}..." → ${pnlStr} (${position.pnlPercent.toFixed(1)}%)`
    );

    return position;
}

/**
 * Update all open positions with current market prices.
 */
export async function refreshPrices(wallet: WalletState, config?: BotConfig): Promise<void> {
    console.log("  🔄 Refreshing position prices...");
    let updated = 0;

    for (const pos of wallet.positions) {
        if (pos.status !== "open" || !pos.tokenId) continue;

        const midpoint = await getMidpoint(pos.tokenId);
        if (midpoint !== null && midpoint > 0) {
            pos.currentPrice = midpoint;
            pos.pnl = pos.shares * pos.currentPrice - pos.amount;
            pos.pnlPercent = (pos.pnl / pos.amount) * 100;
            updated++;

            // Record snapshot in DB
            if (config) {
                const db = loadDb(config);
                recordPriceSnapshot(db, pos.id, midpoint);
            }
        }

        // Rate limit
        await new Promise((r) => setTimeout(r, 200));
    }

    recalcTotals(wallet);
    saveWallet(wallet, config);
    console.log(`  ✅ Updated ${updated}/${wallet.positions.length} positions`);
}

/**
 * Auto-invest in top deals from the deal finder.
 * Spreads investment across top N deals.
 */
export function autoInvest(
    wallet: WalletState,
    deals: ScoredDeal[],
    maxDeals: number = 3,
    amountPerDeal: number = 50,
    config?: BotConfig
): DemoPosition[] {
    console.log(
        `\n💰 Auto-investing $${amountPerDeal} each in top ${maxDeals} deals...`
    );

    const opened: DemoPosition[] = [];
    const topDeals = deals.slice(0, maxDeals);

    for (const deal of topDeals) {
        if (wallet.currentBalance < amountPerDeal) {
            console.log("  ⚠️  Insufficient balance for more investments");
            break;
        }

        const pos = openPosition(wallet, deal, amountPerDeal, undefined, config);
        if (pos) {
            opened.push(pos);
        }
    }

    return opened;
}

/**
 * Recalculate wallet totals.
 */
function recalcTotals(wallet: WalletState): void {
    const openValue = wallet.positions.reduce(
        (sum, p) => sum + p.shares * p.currentPrice,
        0
    );
    const openCost = wallet.positions.reduce(
        (sum, p) => sum + p.amount,
        0
    );
    const realizedPnl = wallet.closedPositions.reduce(
        (sum, p) => sum + p.pnl,
        0
    );
    const unrealizedPnl = openValue - openCost;

    wallet.totalPnl = realizedPnl + unrealizedPnl;
    wallet.totalPnlPercent =
        wallet.initialBalance > 0
            ? (wallet.totalPnl / wallet.initialBalance) * 100
            : 0;
}

function generateId(): string {
    return `pos_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

/**
 * Suggest optimal order price based on strategy.
 */
export function suggestPrice(
    orderBook: any, // OrderBookSummary
    side: "BUY" | "SELL",
    strategy: "aggressive" | "passive" | "mid"
): number {
    if (!orderBook || !orderBook.bids || !orderBook.asks) return 0;

    // Sort bids descend, asks ascend
    // Assuming orderBook comes sorted from Gamma/CLOB, but let's be safe if we had raw data.
    // Gamma API orderbook usually has {bids: [], asks: []}

    // Simple heuristic if arrays are populated
    const bestBid = Number(orderBook.bids[0]?.price || 0);
    const bestAsk = Number(orderBook.asks[0]?.price || 1);

    if (bestBid === 0 || bestAsk === 1) return 0; // Invalid book

    const spread = bestAsk - bestBid;
    const mid = (bestAsk + bestBid) / 2;

    if (side === "BUY") {
        if (strategy === "aggressive") return bestAsk;
        if (strategy === "passive") return bestBid + (spread * 0.1); // Slightly above bid
        return mid;
    } else {
        if (strategy === "aggressive") return bestBid;
        if (strategy === "passive") return bestAsk - (spread * 0.1); // Slightly below ask
        return mid;
    }
}
