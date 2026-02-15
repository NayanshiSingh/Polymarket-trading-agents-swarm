import { NextResponse } from "next/server";
import fs from "fs";
import path from "path";

const HISTORY_DIR = path.join(process.cwd(), "../data/price_history");
const DB_PATH = path.join(process.cwd(), "../data/db.json");

export async function GET(
    request: Request,
    { params }: { params: Promise<{ id: string }> }
) {
    const { id } = await params;

    // Get trade info from DB
    let trade = null;
    try {
        const db = JSON.parse(fs.readFileSync(DB_PATH, "utf-8"));
        trade = db.trades?.find((t: any) => t.id === id) || null;
    } catch { }

    // Get detailed price history
    let history: any[] = [];
    const historyFile = path.join(HISTORY_DIR, `${id}.json`);
    try {
        if (fs.existsSync(historyFile)) {
            history = JSON.parse(fs.readFileSync(historyFile, "utf-8"));
        }
    } catch { }

    if (!trade) {
        return NextResponse.json({ error: "Trade not found" }, { status: 404 });
    }

    return NextResponse.json({ trade, history });
}
