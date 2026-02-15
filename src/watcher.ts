// ============================================
// Price Watcher — Periodic Trade Performance Tracker
// ============================================
//
// Runs on an interval (default: every 5 minutes) to:
//   1. Pull live prices for all open positions
//   2. Record price snapshots in the JSON DB
//   3. Log portfolio summary
//   4. Detect resolved markets
//
// Usage:
//   npx tsx src/watcher.ts              (run once)
//   npx tsx src/watcher.ts --daemon     (run every 5 min)
//   npx tsx src/watcher.ts --interval 2 (run every 2 min)
//

import "dotenv/config";
import { loadConfig } from "./types.js";
import {
    loadDb,
    saveDb,
    getOpenTrades,
    recordPriceSnapshot,
    addWatcherLog,
    type TradeRecord,
    type WatcherLogEntry,
} from "./db/jsonDb.js";
import { getMidpoint } from "./api/clob.js";
import { getActiveMarkets } from "./api/gamma.js";

const config = loadConfig();

/**
 * Run one price update cycle.
 */
async function runWatcherCycle(): Promise<void> {
    const db = loadDb(config);
    const openTrades = getOpenTrades(db);

    const now = new Date();
    const timeStr = now.toLocaleTimeString();

    if (openTrades.length === 0) {
        console.log(`[${timeStr}] 📭 No open positions to track`);
        return;
    }

    console.log(
        `[${timeStr}] 🔄 Updating ${openTrades.length} open position(s)...`
    );

    let updated = 0;
    let totalValue = 0;
    let totalCost = 0;

    for (const trade of openTrades) {
        if (!trade.tokenId) continue;

        try {
            const midpoint = await getMidpoint(trade.tokenId);
            if (midpoint !== null && midpoint > 0) {
                const oldPrice = trade.currentPrice;
                recordPriceSnapshot(db, trade.id, midpoint);

                const currentValue = trade.shares * midpoint;
                const pnl = currentValue - trade.amount;
                const pnlPct = (pnl / trade.amount) * 100;
                const priceChange = midpoint - oldPrice;
                const arrow = priceChange > 0 ? "📈" : priceChange < 0 ? "📉" : "➡️";

                console.log(
                    `  ${arrow} ${trade.question.slice(0, 40)}... | ` +
                    `${trade.outcome} ${(midpoint * 100).toFixed(1)}¢ ` +
                    `(was ${(oldPrice * 100).toFixed(1)}¢) | ` +
                    `P&L: ${pnl >= 0 ? "+" : ""}$${pnl.toFixed(2)} (${pnlPct >= 0 ? "+" : ""}${pnlPct.toFixed(1)}%)`
                );

                totalValue += currentValue;
                totalCost += trade.amount;
                updated++;
            }
        } catch (err: any) {
            console.log(`  ❌ Failed to update ${trade.id.slice(0, 15)}: ${err.message}`);
        }

        // Rate limit
        await sleep(300);
    }

    // Check for resolved markets (price = 1.0 or 0.0)
    for (const trade of openTrades) {
        if (trade.currentPrice >= 0.99 || trade.currentPrice <= 0.01) {
            const won = trade.currentPrice >= 0.99;
            console.log(
                `  🏁 RESOLVED: "${trade.question.slice(0, 40)}..." → ${won ? "WON ✅" : "LOST ❌"}`
            );
            // Mark as resolved in wallet too
            const walletPos = db.wallet.positions.find((p) => p.id === trade.id);
            if (walletPos) {
                walletPos.currentPrice = trade.currentPrice;
                walletPos.pnl = walletPos.shares * trade.currentPrice - walletPos.amount;
                walletPos.pnlPercent = (walletPos.pnl / walletPos.amount) * 100;
            }
        }
    }

    // Update wallet positions with latest prices
    for (const walletPos of db.wallet.positions) {
        const trade = db.trades.find((t) => t.id === walletPos.id);
        if (trade) {
            walletPos.currentPrice = trade.currentPrice;
            walletPos.pnl = walletPos.shares * trade.currentPrice - walletPos.amount;
            walletPos.pnlPercent = (walletPos.pnl / walletPos.amount) * 100;
        }
    }

    // Recalculate wallet totals
    const openValue = db.wallet.positions.reduce(
        (sum, p) => sum + p.shares * p.currentPrice, 0
    );
    const openCost = db.wallet.positions.reduce(
        (sum, p) => sum + p.amount, 0
    );
    const realizedPnl = db.wallet.closedPositions.reduce(
        (sum, p) => sum + p.pnl, 0
    );
    const unrealizedPnl = openValue - openCost;
    db.wallet.totalPnl = realizedPnl + unrealizedPnl;
    db.wallet.totalPnlPercent = db.wallet.initialBalance > 0
        ? (db.wallet.totalPnl / db.wallet.initialBalance) * 100
        : 0;
    db.wallet.lastUpdated = now.toISOString();

    // Log this run
    const portfolioValue = db.wallet.currentBalance + openValue;
    const logEntry: WatcherLogEntry = {
        timestamp: now.toISOString(),
        positionsUpdated: updated,
        totalPositions: openTrades.length,
        portfolioValue,
        totalPnl: db.wallet.totalPnl,
    };
    addWatcherLog(db, logEntry);

    // Summary
    const totalPnl = portfolioValue - db.wallet.initialBalance;
    const pnlIcon = totalPnl >= 0 ? "🟢" : "🔴";
    console.log(
        `\n  💼 Portfolio: $${portfolioValue.toFixed(2)} | ` +
        `${pnlIcon} P&L: ${totalPnl >= 0 ? "+" : ""}$${totalPnl.toFixed(2)} ` +
        `(${db.wallet.totalPnlPercent >= 0 ? "+" : ""}${db.wallet.totalPnlPercent.toFixed(1)}%) | ` +
        `${updated}/${openTrades.length} updated`
    );

    // Show price history sparkline for each trade
    console.log("\n  ── PRICE HISTORY ──");
    for (const trade of openTrades) {
        if (trade.priceHistory.length >= 2) {
            const prices = trade.priceHistory.slice(-10).map((s) => s.price);
            const sparkline = miniSparkline(prices);
            const first = trade.priceHistory[0].price;
            const last = prices[prices.length - 1];
            const totalChange = ((last - first) / first) * 100;
            console.log(
                `  ${sparkline} ${trade.question.slice(0, 35)}... ` +
                `${(first * 100).toFixed(1)}¢→${(last * 100).toFixed(1)}¢ ` +
                `(${totalChange >= 0 ? "+" : ""}${totalChange.toFixed(1)}% since entry)`
            );
        }
    }
}

/**
 * Mini ASCII sparkline from price array.
 */
function miniSparkline(prices: number[]): string {
    if (prices.length < 2) return "─";
    const min = Math.min(...prices);
    const max = Math.max(...prices);
    const range = max - min || 0.001;
    const chars = "▁▂▃▄▅▆▇█";
    return prices
        .map((p) => {
            const idx = Math.round(((p - min) / range) * (chars.length - 1));
            return chars[idx];
        })
        .join("");
}

function sleep(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
}

// --- Main ---

async function main() {
    const args = process.argv.slice(2);
    const isDaemon = args.includes("--daemon") || args.includes("-d");
    const intervalIdx = args.indexOf("--interval");
    const intervalMinutes = intervalIdx >= 0 ? parseInt(args[intervalIdx + 1]) || 5 : 5;

    console.log("\n⏰ Polymarket Price Watcher");
    console.log(`📅 ${new Date().toLocaleString()}`);

    if (isDaemon) {
        console.log(`🔁 Running every ${intervalMinutes} minute(s). Press Ctrl+C to stop.\n`);

        // Run immediately
        await runWatcherCycle();

        // Then on interval
        setInterval(async () => {
            console.log("\n" + "─".repeat(60));
            try {
                await runWatcherCycle();
            } catch (err: any) {
                console.error(`❌ Watcher error: ${err.message}`);
            }
        }, intervalMinutes * 60 * 1000);
    } else {
        // Single run
        await runWatcherCycle();
        console.log("\n💡 Tip: Use --daemon to run continuously, --interval N for custom minutes");
    }
}

main().catch((err) => {
    console.error("❌ Watcher fatal error:", err.message);
    process.exit(1);
});
