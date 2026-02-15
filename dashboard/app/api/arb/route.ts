import { NextResponse } from "next/server";
import fs from "fs";
import path from "path";

const ARB_PATH = path.join(process.cwd(), "../output/arb.json");

export async function GET() {
    try {
        if (!fs.existsSync(ARB_PATH)) {
            return NextResponse.json({ opportunities: [], marketsScanned: 0, totalPotentialProfit: 0 });
        }
        const data = JSON.parse(fs.readFileSync(ARB_PATH, "utf-8"));
        return NextResponse.json(data);
    } catch {
        return NextResponse.json({ opportunities: [], marketsScanned: 0, totalPotentialProfit: 0 });
    }
}
