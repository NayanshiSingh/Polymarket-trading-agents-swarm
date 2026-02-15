import { NextResponse } from "next/server";
import fs from "fs";
import path from "path";

const DB_PATH = path.join(process.cwd(), "../data/db.json");

export const dynamic = 'force-dynamic';

export function readDb() {
    try {
        if (fs.existsSync(DB_PATH)) {
            return JSON.parse(fs.readFileSync(DB_PATH, "utf-8"));
        }
    } catch { }
    return null;
}

export async function GET() {
    const db = readDb();
    if (!db) {
        return NextResponse.json({ error: "No database found" }, { status: 404 });
    }

    const wallet = db.wallet;
    const trades = db.trades || [];
    const openTrades = trades.filter((t: any) => t.status === "open");
    const closedTrades = trades.filter((t: any) => t.status === "closed");

    const openValue = wallet.positions?.reduce(
        (sum: number, p: any) => sum + p.shares * p.currentPrice, 0
    ) || 0;

    const totalValue = wallet.currentBalance + openValue;
    const totalPnl = totalValue - wallet.initialBalance;
    const pnlPercent = wallet.initialBalance > 0
        ? (totalPnl / wallet.initialBalance) * 100 : 0;

    return NextResponse.json({
        cash: wallet.currentBalance,
        positionValue: openValue,
        totalValue,
        totalPnl,
        pnlPercent,
        initialBalance: wallet.initialBalance,
        openPositions: openTrades.length,
        closedPositions: closedTrades.length,
        totalTrades: trades.length,
        wins: closedTrades.filter((t: any) => t.pnl > 0).length,
        losses: closedTrades.filter((t: any) => t.pnl < 0).length,
        lastUpdated: wallet.lastUpdated,
        stats: db.stats,
        watcherRuns: db.watcherLog?.length || 0,
    });
}
