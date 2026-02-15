import { NextResponse } from "next/server";
import fs from "fs";
import path from "path";

const DB_PATH = path.join(process.cwd(), "../data/db.json");

export const dynamic = 'force-dynamic';

export async function GET() {
    try {
        if (!fs.existsSync(DB_PATH)) {
            return NextResponse.json({ trades: [] });
        }
        const db = JSON.parse(fs.readFileSync(DB_PATH, "utf-8"));
        const trades = (db.trades || []).map((t: any) => ({
            ...t,
            priceHistory: t.priceHistory?.slice(-20) || [],
        }));
        return NextResponse.json({ trades });
    } catch {
        return NextResponse.json({ trades: [] });
    }
}
