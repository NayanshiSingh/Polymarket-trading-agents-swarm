// ============================================
// WebSocket Price Feed — Real-Time Market Data
// ============================================
//
// Connects to Polymarket's WebSocket API for:
//   - Real-time price updates (sub-second)
//   - Order book changes
//   - Trade notifications
//
// Usage:
//   npx tsx src/wsWatcher.ts              (watch all open positions)
//   npx tsx src/wsWatcher.ts --arb        (also scan for arb opportunities)
//

import "dotenv/config";
import WebSocket, { WebSocketServer } from "ws";
import { loadConfig } from "./types.js";
import {
    loadDb,
    saveDb,
    getOpenTrades,
    recordPriceSnapshot,
    addWatcherLog,
    type WatcherLogEntry,
} from "./db/jsonDb.js";

const WS_URL = "wss://ws-subscriptions-clob.polymarket.com/ws/market";
const RECONNECT_DELAY = 5000;
const PING_INTERVAL = 10000;
const SNAPSHOT_INTERVAL = 60000; // Record snapshot every 60s

const config = loadConfig();

interface PriceState {
    tokenId: string;
    tradeId: string;
    question: string;
    outcome: string;
    entryPrice: number;
    lastPrice: number;
    lastUpdate: number;
}

/**
 * Start the WebSocket price watcher.
 */
async function startWsWatcher() {
    console.log("\n⚡ Polymarket Real-Time Price Watcher");
    console.log(`📅 ${new Date().toLocaleString()}`);

    const db = loadDb(config);
    const openTrades = getOpenTrades(db);

    // Build price state map from open trades
    const priceMap = new Map<string, PriceState>();
    const tokenToCondition = new Map<string, string>();

    for (const trade of openTrades) {
        if (!trade.tokenId) continue;
        priceMap.set(trade.tokenId, {
            tokenId: trade.tokenId,
            tradeId: trade.id,
            question: trade.question,
            outcome: trade.outcome,
            entryPrice: trade.entryPrice,
            lastPrice: trade.currentPrice,
            lastUpdate: Date.now(),
        });
        if (trade.conditionId) {
            tokenToCondition.set(trade.tokenId, trade.conditionId);
        }
    }

    // Collect unique condition IDs from open trades
    const tradeConditionIds = openTrades
        .map((t) => t.conditionId)
        .filter(Boolean);

    // Also collect condition IDs from discovery feed markets for live price updates
    const marketConditionIds = (db.markets || [])
        .map((m: any) => m.conditionId)
        .filter(Boolean);

    const conditionIds = [...new Set([...tradeConditionIds, ...marketConditionIds])];

    if (conditionIds.length === 0) {
        console.log("\n📭 No open positions or discovery markets to track.");
        console.log("💡 Run a scan first: npx tsx src/index.ts scan");
        console.log("   WebSocket server still running on port 8080 for dashboard...");
        // Keep the process alive for the WS server even with nothing to subscribe to
        return;
    }

    console.log(`\n📡 Subscribing to ${conditionIds.length} market(s)...`);
    if (openTrades.length > 0) {
        console.log(`  📌 ${openTrades.length} open position(s)`);
        for (const trade of openTrades) {
            console.log(`     ${trade.question.slice(0, 50)}... (${trade.outcome})`);
        }
    }
    if (marketConditionIds.length > 0) {
        console.log(`  📌 ${marketConditionIds.length} discovery market(s)`);
    }

    // Connect and subscribe
    connectWebSocket(conditionIds, priceMap);
}

function connectWebSocket(
    conditionIds: string[],
    priceMap: Map<string, PriceState>
) {
    let ws: WebSocket;
    let pingTimer: NodeJS.Timeout;
    let snapshotTimer: NodeJS.Timeout;
    let reconnectAttempt = 0;

    function connect() {
        ws = new WebSocket(WS_URL);

        ws.on("open", () => {
            console.log(`\n🟢 WebSocket connected`);
            reconnectAttempt = 0;

            // Subscribe to price channels for each market
            for (const conditionId of conditionIds) {
                const subscribeMsg = {
                    type: "subscribe",
                    channel: "price",
                    assets_id: conditionId,
                };
                ws.send(JSON.stringify(subscribeMsg));
            }

            console.log(`  📡 Subscribed to ${conditionIds.length} price channel(s)`);
            console.log("  🔄 Watching for price changes... (Ctrl+C to stop)\n");

            // Start ping/pong heartbeat
            pingTimer = setInterval(() => {
                if (ws.readyState === WebSocket.OPEN) {
                    ws.send("PING");
                }
            }, PING_INTERVAL);

            // Periodic snapshot recording
            snapshotTimer = setInterval(() => {
                recordAllSnapshots(priceMap);
            }, SNAPSHOT_INTERVAL);
        });

        ws.on("message", (raw: Buffer) => {
            const data = raw.toString();
            if (data === "PONG") return;

            try {
                const msg = JSON.parse(data);
                handleMessage(msg, priceMap);
            } catch {
                // Ignore non-JSON messages
            }
        });

        ws.on("close", (code: number) => {
            console.log(`\n🔴 WebSocket closed (code: ${code})`);
            clearInterval(pingTimer);
            clearInterval(snapshotTimer);

            // Record final snapshots
            recordAllSnapshots(priceMap);

            // Reconnect with backoff
            reconnectAttempt++;
            const delay = Math.min(RECONNECT_DELAY * Math.pow(1.5, reconnectAttempt), 30000);
            console.log(`  🔄 Reconnecting in ${(delay / 1000).toFixed(0)}s...`);
            setTimeout(connect, delay);
        });

        ws.on("error", (err: Error) => {
            console.error(`  ❌ WebSocket error: ${err.message}`);
        });
    }

    // Handle graceful shutdown
    process.on("SIGINT", () => {
        console.log("\n\n⏹️  Stopping watcher...");
        recordAllSnapshots(priceMap);
        clearInterval(pingTimer);
        clearInterval(snapshotTimer);
        ws?.close();
        printSummary(priceMap);
        process.exit(0);
    });

    connect();
}

// --- WebSocket Broadcasting ---
const wss = new WebSocketServer({ port: 8080 });

function broadcast(data: any) {
    const msg = JSON.stringify(data);
    wss.clients.forEach((client: WebSocket) => {
        if (client.readyState === WebSocket.OPEN) {
            client.send(msg);
        }
    });
}

function handleMessage(msg: any, priceMap: Map<string, PriceState>) {
    // Handle different message formats from Polymarket WS
    // Price update format varies — handle the common ones

    if (msg.type === "price" || msg.channel === "price") {
        const changes = msg.data || msg.changes || [msg];

        for (const change of Array.isArray(changes) ? changes : [changes]) {
            const tokenId = change.asset_id || change.token_id || change.id;
            const conditionId = change.condition_id || change.market || null;
            const price = parseFloat(change.price || change.mid || change.midpoint || "0");

            if (!tokenId || !price) continue;

            const state = priceMap.get(tokenId);

            if (state) {
                // This is an open trade — full price update
                const oldPrice = state.lastPrice;
                const priceChange = price - oldPrice;

                if (Math.abs(priceChange) < 0.001) continue; // Ignore tiny changes

                state.lastPrice = price;
                state.lastUpdate = Date.now();

                const pnlValue = (price - state.entryPrice);
                const pnlPercent = state.entryPrice > 0 ? (pnlValue / state.entryPrice) * 100 : 0;

                const changeIcon = priceChange > 0 ? "📈" : "📉";
                const changeStr = priceChange > 0 ? `+${(priceChange * 100).toFixed(1)}¢` : `${(priceChange * 100).toFixed(1)}¢`;

                const time = new Date().toLocaleTimeString();
                console.log(
                    `  ${changeIcon} [${time}] ${state.question.slice(0, 35)}... ` +
                    `${state.outcome} ${(price * 100).toFixed(1)}¢ (${changeStr}) ` +
                    `P&L: ${pnlPercent >= 0 ? "+" : ""}${pnlPercent.toFixed(1)}%`
                );

                // Broadcast trade-level update to dashboard
                broadcast({
                    type: "price_update",
                    tradeId: state.tradeId,
                    price: price,
                    pnlPercent: pnlPercent
                });
            }

            // Always broadcast a market-level price update for discovery feed
            if (conditionId) {
                broadcast({
                    type: "market_price_update",
                    conditionId: conditionId,
                    tokenId: tokenId,
                    price: price,
                });
            }
        }
    }
}

function recordAllSnapshots(priceMap: Map<string, PriceState>) {
    const db = loadDb(config);
    let updated = 0;

    for (const [, state] of priceMap) {
        if (state.lastPrice > 0) {
            recordPriceSnapshot(db, state.tradeId, state.lastPrice);

            // Also update wallet position
            const walletPos = db.wallet.positions.find((p) => p.id === state.tradeId);
            if (walletPos) {
                walletPos.currentPrice = state.lastPrice;
                walletPos.pnl = walletPos.shares * state.lastPrice - walletPos.amount;
                walletPos.pnlPercent = (walletPos.pnl / walletPos.amount) * 100;
            }
            updated++;
        }
    }

    // Recalculate wallet
    const openValue = db.wallet.positions.reduce(
        (sum, p) => sum + p.shares * p.currentPrice, 0
    );
    const realizedPnl = db.wallet.closedPositions.reduce(
        (sum, p) => sum + p.pnl, 0
    );
    const unrealizedPnl = openValue - db.wallet.positions.reduce((s, p) => s + p.amount, 0);
    db.wallet.totalPnl = realizedPnl + unrealizedPnl;
    db.wallet.totalPnlPercent = db.wallet.initialBalance > 0
        ? (db.wallet.totalPnl / db.wallet.initialBalance) * 100 : 0;
    db.wallet.lastUpdated = new Date().toISOString();

    const portfolioValue = db.wallet.currentBalance + openValue;
    const logEntry: WatcherLogEntry = {
        timestamp: new Date().toISOString(),
        positionsUpdated: updated,
        totalPositions: priceMap.size,
        portfolioValue,
        totalPnl: db.wallet.totalPnl,
    };
    addWatcherLog(db, logEntry);

    if (updated > 0) {
        const time = new Date().toLocaleTimeString();
        console.log(`  💾 [${time}] Snapshot saved (${updated} positions, portfolio: $${portfolioValue.toFixed(2)})`);
    }
}

function printSummary(priceMap: Map<string, PriceState>) {
    console.log("\n" + "═".repeat(50));
    console.log("  📊 SESSION SUMMARY");
    console.log("═".repeat(50));

    for (const [, state] of priceMap) {
        const pnl = (state.lastPrice - state.entryPrice) / state.entryPrice * 100;
        const icon = pnl >= 0 ? "🟢" : "🔴";
        console.log(
            `  ${icon} ${state.question.slice(0, 40)}...\n` +
            `     ${state.outcome} | Entry: ${(state.entryPrice * 100).toFixed(1)}¢ → ` +
            `Last: ${(state.lastPrice * 100).toFixed(1)}¢ | ` +
            `${pnl >= 0 ? "+" : ""}${pnl.toFixed(1)}%`
        );
    }

    console.log("═".repeat(50));
}

// --- Main ---
startWsWatcher().catch((err) => {
    console.error("❌ Fatal error:", err.message);
    process.exit(1);
});
