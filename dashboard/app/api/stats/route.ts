import { NextResponse } from "next/server";
import fs from "fs";
import path from "path";

const DB_PATH = path.join(process.cwd(), "../data/db.json");

export async function GET() {
    try {
        if (!fs.existsSync(DB_PATH)) {
            return NextResponse.json({ watcherLog: [], stats: {} });
        }
        const db = JSON.parse(fs.readFileSync(DB_PATH, "utf-8"));
        return NextResponse.json({
            watcherLog: (db.watcherLog || []).slice(-50),
            stats: db.stats || {},
        });
    } catch {
        return NextResponse.json({ watcherLog: [], stats: {} });
    }
}
