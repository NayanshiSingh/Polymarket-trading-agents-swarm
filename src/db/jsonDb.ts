// ============================================
// JSON Database — Persistent Trade, Market & Price Store
// ============================================
//
// Stores trades, markets, price history, and wallet state
// in structured JSON files under data/.
//
// Collections:
//   data/db.json         — master DB (trades, markets, wallet, metadata)
//   data/price_history/  — per-position price snapshots over time
//

import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import type {
    DemoPosition,
    WalletState,
    BotConfig,
    GammaMarket,
    MarketRecord,
    OrderBookSummary,
} from "../types.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = path.join(__dirname, "../../data");
const DB_PATH = path.join(DATA_DIR, "db.json");
const HISTORY_DIR = path.join(DATA_DIR, "price_history");

// --- DB Schema ---

export interface PriceSnapshot {
    timestamp: string;
    price: number;
    pnl: number;
    pnlPercent: number;
}

export interface TradeRecord {
    id: string;
    marketId: string;
    conditionId: string;
    tokenId: string;
    question: string;
    outcome: string;
    entryPrice: number;
    currentPrice: number;
    amount: number;
    shares: number;
    openedAt: string;
    closedAt: string | null;
    status: "open" | "closed" | "resolved";
    pnl: number;
    pnlPercent: number;
    llmScore: number | null;
    llmReasoning: string | null;
    dealScore: number | null;
    confidence: string | null;
    priceHistory: PriceSnapshot[];
}

export interface Database {
    version: number;
    createdAt: string;
    wallet: WalletState;
    trades: TradeRecord[];
    markets: MarketRecord[];
    watcherLog: WatcherLogEntry[];
    stats: {
        totalScans: number;
        totalInvestments: number;
        lastScanAt: string | null;
        lastWatcherRunAt: string | null;
    };
}

export interface WatcherLogEntry {
    timestamp: string;
    positionsUpdated: number;
    totalPositions: number;
    portfolioValue: number;
    totalPnl: number;
}

// --- Database Operations ---

function ensureDirs(): void {
    if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
    if (!fs.existsSync(HISTORY_DIR)) fs.mkdirSync(HISTORY_DIR, { recursive: true });
}

/**
 * Load database from disk. Creates fresh DB if none exists.
 */
export function loadDb(config: BotConfig): Database {
    ensureDirs();

    try {
        if (fs.existsSync(DB_PATH)) {
            const raw = fs.readFileSync(DB_PATH, "utf-8");
            const db = JSON.parse(raw) as Database;
            // Migrate old data if needed
            if (!db.watcherLog) db.watcherLog = [];
            if (!db.markets) db.markets = [];
            if (!db.stats) db.stats = { totalScans: 0, totalInvestments: 0, lastScanAt: null, lastWatcherRunAt: null };
            return db;
        }
    } catch (err) {
        console.log("  ⚠️  Could not load DB, creating fresh one");
    }

    // Also migrate from old wallet.json if it exists
    const oldWalletPath = path.join(DATA_DIR, "wallet.json");
    let wallet: WalletState;

    if (fs.existsSync(oldWalletPath)) {
        try {
            wallet = JSON.parse(fs.readFileSync(oldWalletPath, "utf-8"));
            console.log("  📦 Migrated existing wallet.json → db.json");
        } catch {
            wallet = freshWallet(config);
        }
    } else {
        wallet = freshWallet(config);
    }

    const db: Database = {
        version: 2,
        createdAt: new Date().toISOString(),
        wallet,
        trades: migratePositionsToTrades(wallet),
        markets: [],
        watcherLog: [],
        stats: {
            totalScans: 0,
            totalInvestments: 0,
            lastScanAt: null,
            lastWatcherRunAt: null,
        },
    };

    saveDb(db);
    return db;
}

/**
 * Save database to disk.
 */
export function saveDb(db: Database): void {
    ensureDirs();
    fs.writeFileSync(DB_PATH, JSON.stringify(db, null, 2));
}

// --- Market Operations ---

/**
 * Upsert a market record. If it already exists, update; if new, insert.
 * Key: conditionId
 */
export function upsertMarket(
    db: Database,
    market: GammaMarket,
    source: "market-scan" | "top-trader",
    orderBook?: OrderBookSummary | null
): MarketRecord {
    const existing = db.markets.find((m) => m.conditionId === market.conditionId);

    if (existing) {
        // Update existing record
        existing.outcomePrices = market.outcomePrices;
        existing.volume = market.volume;
        existing.volume24hr = market.volume24hr;
        existing.liquidityNum = market.liquidityNum;
        existing.lastUpdatedAt = new Date().toISOString();
        if (orderBook) existing.orderBook = orderBook;
        // Upgrade source if found in both
        if (existing.source !== source && existing.source !== "both") {
            existing.source = "both";
        }
        return existing;
    }

    // Insert new record
    const record: MarketRecord = {
        conditionId: market.conditionId,
        marketId: market.id,
        question: market.question,
        slug: market.slug,
        endDate: market.endDate,
        outcomePrices: market.outcomePrices,
        volume: market.volume,
        volume24hr: market.volume24hr,
        liquidityNum: market.liquidityNum,
        clobTokenIds: market.clobTokenIds,
        source,
        isInformationDriven: false,
        informationNote: null,
        firstSeenAt: new Date().toISOString(),
        lastUpdatedAt: new Date().toISOString(),
        orderBook: orderBook || null,
        researchResult: null,
    };

    db.markets.push(record);
    return record;
}

/**
 * Find a market by conditionId.
 */
export function findMarket(db: Database, conditionId: string): MarketRecord | undefined {
    return db.markets.find((m) => m.conditionId === conditionId);
}

/**
 * Get all information-driven markets.
 */
export function getInformationDrivenMarkets(db: Database): MarketRecord[] {
    return db.markets.filter((m) => m.isInformationDriven);
}

/**
 * Search markets by question text.
 */
export function searchMarkets(db: Database, query: string): MarketRecord[] {
    const lower = query.toLowerCase();
    return db.markets.filter((m) =>
        m.question.toLowerCase().includes(lower)
    );
}

// --- Trade Operations ---

/**
 * Add a new trade record to the DB.
 */
export function addTrade(
    db: Database,
    position: DemoPosition,
    dealScore?: number | null,
    llmScore?: number | null,
    llmReasoning?: string | null,
    confidence?: string | null
): TradeRecord {
    const trade: TradeRecord = {
        id: position.id,
        marketId: position.marketId,
        conditionId: position.conditionId,
        tokenId: position.tokenId,
        question: position.question,
        outcome: position.outcome,
        entryPrice: position.entryPrice,
        currentPrice: position.currentPrice,
        amount: position.amount,
        shares: position.shares,
        openedAt: position.openedAt,
        closedAt: null,
        status: position.status,
        pnl: position.pnl,
        pnlPercent: position.pnlPercent,
        llmScore: llmScore ?? null,
        llmReasoning: llmReasoning ?? null,
        dealScore: dealScore ?? null,
        confidence: confidence ?? null,
        priceHistory: [
            {
                timestamp: position.openedAt,
                price: position.entryPrice,
                pnl: 0,
                pnlPercent: 0,
            },
        ],
    };

    db.trades.push(trade);
    db.stats.totalInvestments++;
    saveDb(db);
    return trade;
}

/**
 * Record a price snapshot for a trade.
 */
export function recordPriceSnapshot(
    db: Database,
    tradeId: string,
    price: number
): void {
    const trade = db.trades.find((t) => t.id === tradeId);
    if (!trade) return;

    trade.currentPrice = price;
    trade.pnl = trade.shares * price - trade.amount;
    trade.pnlPercent = (trade.pnl / trade.amount) * 100;

    const snapshot: PriceSnapshot = {
        timestamp: new Date().toISOString(),
        price,
        pnl: trade.pnl,
        pnlPercent: trade.pnlPercent,
    };

    trade.priceHistory.push(snapshot);

    // Also save individual history file for detailed charting
    const historyFile = path.join(HISTORY_DIR, `${tradeId}.json`);
    let history: PriceSnapshot[] = [];
    try {
        if (fs.existsSync(historyFile)) {
            history = JSON.parse(fs.readFileSync(historyFile, "utf-8"));
        }
    } catch { /* start fresh */ }
    history.push(snapshot);
    fs.writeFileSync(historyFile, JSON.stringify(history, null, 2));
}

/**
 * Close a trade in the DB.
 */
export function closeTrade(db: Database, tradeId: string, finalPrice: number): TradeRecord | null {
    const trade = db.trades.find((t) => t.id === tradeId);
    if (!trade) return null;

    trade.currentPrice = finalPrice;
    trade.pnl = trade.shares * finalPrice - trade.amount;
    trade.pnlPercent = (trade.pnl / trade.amount) * 100;
    trade.status = "closed";
    trade.closedAt = new Date().toISOString();

    recordPriceSnapshot(db, tradeId, finalPrice);
    saveDb(db);
    return trade;
}

/**
 * Get all open trades.
 */
export function getOpenTrades(db: Database): TradeRecord[] {
    return db.trades.filter((t) => t.status === "open");
}

/**
 * Get trade history (all trades).
 */
export function getAllTrades(db: Database): TradeRecord[] {
    return db.trades;
}

/**
 * Get price history for a specific trade.
 */
export function getTradeHistory(tradeId: string): PriceSnapshot[] {
    const historyFile = path.join(HISTORY_DIR, `${tradeId}.json`);
    try {
        if (fs.existsSync(historyFile)) {
            return JSON.parse(fs.readFileSync(historyFile, "utf-8"));
        }
    } catch { /* empty */ }
    return [];
}

/**
 * Add a watcher log entry.
 */
export function addWatcherLog(
    db: Database,
    entry: WatcherLogEntry
): void {
    db.watcherLog.push(entry);
    // Keep only last 500 entries
    if (db.watcherLog.length > 500) {
        db.watcherLog = db.watcherLog.slice(-500);
    }
    db.stats.lastWatcherRunAt = entry.timestamp;
    saveDb(db);
}

// --- Helpers ---

function freshWallet(config: BotConfig): WalletState {
    return {
        initialBalance: config.initialBalance,
        currentBalance: config.initialBalance,
        positions: [],
        closedPositions: [],
        totalDeposited: config.initialBalance,
        totalPnl: 0,
        totalPnlPercent: 0,
        lastUpdated: new Date().toISOString(),
    };
}

/**
 * Migrate existing wallet positions into trade records.
 */
function migratePositionsToTrades(wallet: WalletState): TradeRecord[] {
    const trades: TradeRecord[] = [];

    for (const pos of [...wallet.positions, ...wallet.closedPositions]) {
        trades.push({
            id: pos.id,
            marketId: pos.marketId,
            conditionId: pos.conditionId,
            tokenId: pos.tokenId,
            question: pos.question,
            outcome: pos.outcome,
            entryPrice: pos.entryPrice,
            currentPrice: pos.currentPrice,
            amount: pos.amount,
            shares: pos.shares,
            openedAt: pos.openedAt,
            closedAt: pos.status === "closed" ? new Date().toISOString() : null,
            status: pos.status,
            pnl: pos.pnl,
            pnlPercent: pos.pnlPercent,
            llmScore: null,
            llmReasoning: null,
            dealScore: null,
            confidence: null,
            priceHistory: [
                {
                    timestamp: pos.openedAt,
                    price: pos.entryPrice,
                    pnl: 0,
                    pnlPercent: 0,
                },
            ],
        });
    }

    return trades;
}
