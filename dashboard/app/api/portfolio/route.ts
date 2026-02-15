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

    // Default starting state if no DB or wallet found
    const defaultWallet = {
        currentBalance: 1000, // Default starting cash
        initialBalance: 1000,
        positions: [],
        lastUpdated: new Date().toISOString()
    };

    const wallet = db?.wallet || defaultWallet;
    const trades = db?.trades || [];
    const openTrades = trades.filter((t: any) => t.status === "open");
    const closedTrades = trades.filter((t: any) => t.status === "closed");

    const openValue = wallet.positions?.reduce(
        (sum: number, p: any) => sum + (p.shares * p.currentPrice), 0
    ) || 0;

    const totalValue = (wallet.currentBalance || 0) + openValue;
    const initialBalance = wallet.initialBalance || totalValue;
    const totalPnl = totalValue - initialBalance;
    const pnlPercent = initialBalance > 0
        ? (totalPnl / initialBalance) * 100 : 0;

    return NextResponse.json({
        cash: wallet.currentBalance || 0,
        positionValue: openValue,
        totalValue,
        totalPnl,
        pnlPercent,
        initialBalance: initialBalance,
        openPositions: openTrades.length,
        closedPositions: closedTrades.length,
        totalTrades: trades.length,
        wins: closedTrades.filter((t: any) => t.pnl > 0).length,
        losses: closedTrades.filter((t: any) => t.pnl < 0).length,
        lastUpdated: wallet.lastUpdated || new Date().toISOString(),
        stats: db?.stats || { totalScans: 0, totalInvestments: 0 },
        watcherRuns: db?.watcherLog?.length || 0,
    });
}
