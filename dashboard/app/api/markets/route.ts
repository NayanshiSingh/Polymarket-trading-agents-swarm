import { NextResponse } from "next/server";
import fs from "fs";
import path from "path";

export const dynamic = 'force-dynamic';

export async function GET() {
    try {
        const projectRoot = path.resolve(process.cwd(), "..");
        const dbPath = path.join(projectRoot, "data", "db.json");

        if (!fs.existsSync(dbPath)) {
            return NextResponse.json({ markets: [] });
        }

        const raw = fs.readFileSync(dbPath, "utf-8");
        const db = JSON.parse(raw);

        // Return markets, sorted by most recently updated
        const markets = (db.markets || [])
            .sort((a: any, b: any) =>
                new Date(b.lastUpdatedAt).getTime() - new Date(a.lastUpdatedAt).getTime()
            );

        return NextResponse.json({ markets });
    } catch (error: any) {
        return NextResponse.json({ error: error.message }, { status: 500 });
    }
}
