// ============================================
// Portfolio Tracker — P&L Dashboard
// ============================================

import type { WalletState, BotConfig } from "../types.js";
import { refreshPrices, loadWallet } from "./demoWallet.js";
import { loadDb, getOpenTrades, getAllTrades, getTradeHistory } from "../db/jsonDb.js";

/**
 * Display a formatted portfolio summary with trade history from DB.
 */
export async function showPortfolio(config: BotConfig): Promise<void> {
    const wallet = loadWallet(config);
    const db = loadDb(config);

    // Refresh all prices first
    if (wallet.positions.length > 0) {
        await refreshPrices(wallet, config);
    }

    console.log("\n" + "═".repeat(60));
    console.log("  💼 DEMO WALLET — PORTFOLIO OVERVIEW");
    console.log("═".repeat(60));

    // Wallet summary
    const totalValue =
        wallet.currentBalance +
        wallet.positions.reduce(
            (sum, p) => sum + p.shares * p.currentPrice,
            0
        );
    const totalPnl = totalValue - wallet.initialBalance;
    const pnlPercent =
        wallet.initialBalance > 0
            ? (totalPnl / wallet.initialBalance) * 100
            : 0;

    const pnlColor = totalPnl >= 0 ? "🟢" : "🔴";
    const pnlStr =
        totalPnl >= 0
            ? `+$${totalPnl.toFixed(2)}`
            : `-$${Math.abs(totalPnl).toFixed(2)}`;

    console.log(
        `\n  💵 Cash Balance:    $${wallet.currentBalance.toFixed(2)}`
    );
    console.log(`  📈 Position Value:  $${(totalValue - wallet.currentBalance).toFixed(2)}`);
    console.log(`  💰 Total Value:     $${totalValue.toFixed(2)}`);
    console.log(
        `  ${pnlColor} Total P&L:       ${pnlStr} (${pnlPercent >= 0 ? "+" : ""}${pnlPercent.toFixed(1)}%)`
    );
    console.log(`  📅 Last Updated:    ${new Date().toLocaleString()}`);

    // Open positions with price history from DB
    const openTrades = getOpenTrades(db);
    if (wallet.positions.length > 0) {
        console.log("\n  ── OPEN POSITIONS ──");
        console.log(
            "  " +
            "Market".padEnd(35) +
            "Side".padEnd(6) +
            "Entry".padEnd(8) +
            "Now".padEnd(8) +
            "Invested".padEnd(10) +
            "P&L".padEnd(12) +
            "History"
        );
        console.log("  " + "─".repeat(90));

        for (const pos of wallet.positions) {
            const question = pos.question.slice(0, 33).padEnd(35);
            const side = pos.outcome.padEnd(6);
            const entry = `${(pos.entryPrice * 100).toFixed(1)}¢`.padEnd(8);
            const now = `${(pos.currentPrice * 100).toFixed(1)}¢`.padEnd(8);
            const invested = `$${pos.amount.toFixed(0)}`.padEnd(10);
            const posValue = pos.shares * pos.currentPrice;
            const posPnl = posValue - pos.amount;
            const posPnlPct = (posPnl / pos.amount) * 100;
            const pnlIcon = posPnl >= 0 ? "↑" : "↓";
            const pnl =
                `${pnlIcon}$${Math.abs(posPnl).toFixed(2)} (${posPnlPct >= 0 ? "+" : ""}${posPnlPct.toFixed(1)}%)`.padEnd(12);

            // Sparkline from DB price history
            const trade = openTrades.find((t) => t.id === pos.id);
            const sparkline = trade && trade.priceHistory.length >= 2
                ? miniSparkline(trade.priceHistory.slice(-10).map((s) => s.price))
                : "─";

            console.log(`  ${question}${side}${entry}${now}${invested}${pnl} ${sparkline}`);
        }
    } else {
        console.log("\n  📭 No open positions");
    }

    // Closed positions (last 5)
    if (wallet.closedPositions.length > 0) {
        console.log("\n  ── RECENT CLOSED POSITIONS ──");
        const recent = wallet.closedPositions.slice(-5).reverse();
        for (const pos of recent) {
            const icon = pos.pnl >= 0 ? "✅" : "❌";
            const pnlStr =
                pos.pnl >= 0
                    ? `+$${pos.pnl.toFixed(2)}`
                    : `-$${Math.abs(pos.pnl).toFixed(2)}`;
            console.log(
                `  ${icon} ${pos.question.slice(0, 40)} → ${pos.outcome} | ${pnlStr} (${pos.pnlPercent >= 0 ? "+" : ""}${pos.pnlPercent.toFixed(1)}%)`
            );
        }
    }

    // Performance stats
    const allTrades = getAllTrades(db);
    const closedTrades = allTrades.filter((t) => t.status === "closed");
    const wins = closedTrades.filter((t) => t.pnl > 0).length;
    const losses = closedTrades.filter((t) => t.pnl < 0).length;

    console.log("\n  ── STATS ──");
    console.log(`  Total Trades:     ${allTrades.length}`);
    console.log(`  Open:             ${openTrades.length}`);
    console.log(`  Closed:           ${closedTrades.length}`);
    if (closedTrades.length > 0) {
        console.log(`  Wins/Losses:      ${wins}W / ${losses}L`);
        const winRate = (wins / closedTrades.length) * 100;
        console.log(`  Win Rate:         ${winRate.toFixed(0)}%`);
    }
    console.log(`  DB Scans:         ${db.stats.totalScans}`);
    console.log(`  Watcher Runs:     ${db.watcherLog.length}`);
    if (db.stats.lastWatcherRunAt) {
        console.log(`  Last Watcher Run: ${new Date(db.stats.lastWatcherRunAt).toLocaleString()}`);
    }

    console.log("\n" + "═".repeat(60));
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
