// ============================================
// Polymarket Deal Finder Bot v2.0 — Main Entrypoint
// ============================================
//
// New commands:
//   scan / discover    — Market scanner + LLM filter + research
//   invest             — Discover + auto-invest
//   traders            — Top trader discovery + research
//   full               — Both sources combined + research + invest
//   portfolio          — Show positions & P&L
//   trades             — Trade history
//   arb                — Arbitrage scanner
//

import "dotenv/config";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { loadConfig } from "./types.js";
import {
    findDeals,
    discoverAndResearch,
    discoverFromTradersAndResearch,
    fullDiscoveryPipeline,
} from "./agents/dealFinder.js";
import { scanForArbitrage } from "./agents/arbScanner.js";
import { loadWallet, autoInvest, closePosition } from "./wallet/demoWallet.js";
import { showPortfolio } from "./wallet/portfolioTracker.js";
import { loadDb, saveDb, getOpenTrades, getAllTrades, getTradeHistory, searchMarkets } from "./db/jsonDb.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const OUTPUT_DIR = path.join(__dirname, "../output");

async function main() {
    const config = loadConfig();
    const command = process.argv[2] || "scan";

    console.log("\n🤖 Polymarket Deal Finder Bot v2.0");
    console.log(`📅 ${new Date().toLocaleString()}`);

    if (!config.openrouterApiKey) {
        console.warn(
            "⚠️  No OPENROUTER_API_KEY set — LLM scoring will use fallback mode"
        );
    }

    if (!config.tavilyApiKey) {
        console.warn(
            "⚠️  No TAVILY_API_KEY set — web research will be unavailable"
        );
    }

    // ============================================
    // NEW: Dashboard Support Commands
    // ============================================

    if (command === "research-condition") {
        const conditionId = process.argv[3];
        if (!conditionId) {
            console.error("❌ Missing conditionId");
            process.exit(1);
        }

        const db = loadDb(config);
        const dbMarket = db.markets.find((m) => m.conditionId === conditionId);

        if (!dbMarket) {
            console.error(`❌ Market not found in DB: ${conditionId}`);
            process.exit(1);
        }

        console.log(`\n🔬 Researching: "${dbMarket.question}"...`);

        // Fetch full market details for description/outcomes
        const { getMarketBySlug } = await import("./api/gamma.js");
        const fullMarket = await getMarketBySlug(dbMarket.slug);

        if (!fullMarket) {
            console.error(`❌ Could not fetch details from Gamma API for: ${dbMarket.slug}`);
            process.exit(1);
        }

        // Prepare analysis object
        const analysis = {
            market: fullMarket,
            orderBook: dbMarket.orderBook || null,
            topTraderOverlap: 0,
            topTraderBias: "None" as const,
            source: dbMarket.source as "market-scan" | "top-trader" | "both",
        };

        // Use the research agent directly
        const { researchDeals } = await import("./agents/researchAgent.js");
        const results = await researchDeals([analysis], config);

        if (results.length > 0 && results[0].researchResult) {
            // Update DB
            dbMarket.researchResult = results[0].researchResult;
            dbMarket.isInformationDriven = true; // Assumed if user manually requested research
            dbMarket.lastUpdatedAt = new Date().toISOString();
            saveDb(db);
            console.log("✅ Research complete and saved to DB");
        } else {
            console.log("⚠️  Research returned no results");
        }
        return; // Exit after command
    }

    if (command === "invest-condition") {
        const conditionId = process.argv[3];
        const amount = parseFloat(process.argv[4]);
        const outcome = process.argv[5]; // "Yes" or "No"

        if (!conditionId || isNaN(amount) || !outcome) {
            console.error("❌ Usage: invest-condition <id> <amount> <outcome>");
            process.exit(1);
        }

        const db = loadDb(config);
        const dbMarket = db.markets.find((m) => m.conditionId === conditionId);

        if (!dbMarket) {
            console.error(`❌ Market not found in DB: ${conditionId}`);
            process.exit(1);
        }

        // Fetch full market details
        const { getMarketBySlug } = await import("./api/gamma.js");
        const fullMarket = await getMarketBySlug(dbMarket.slug);

        if (!fullMarket) {
            console.error(`❌ Could not fetch details from Gamma API for: ${dbMarket.slug}`);
            process.exit(1);
        }

        const wallet = loadWallet(config);
        const { openPosition } = await import("./wallet/demoWallet.js");

        // Mock a ScoredDeal for investment
        const deal = {
            rank: 1,
            market: fullMarket,
            orderBook: dbMarket.orderBook || null,
            topTraderOverlap: 0,
            topTraderBias: "None" as const,
            score: 0, // Manual investment overrides score
            llmScore: null,
            llmReasoning: "Manual investment via dashboard",
            recommendedOutcome: outcome,
            confidence: "Manual",
            researchResult: dbMarket.researchResult,
        };

        const pos = openPosition(wallet, deal, amount, outcome, config);
        if (pos) {
            console.log(`✅ Invested $${amount} in "${fullMarket.question}" (${outcome})`);
        } else {
            console.error("❌ Investment failed (check balance or market status)");
            process.exit(1);
        }
        return; // Exit after command
    }

    switch (command) {
        // ============================================
        // NEW: Discovery + Research Pipeline
        // ============================================

        case "scan":
        case "discover": {
            const result = await discoverAndResearch(config);

            // Save results to output/
            if (!fs.existsSync(OUTPUT_DIR)) {
                fs.mkdirSync(OUTPUT_DIR, { recursive: true });
            }
            const outputPath = path.join(OUTPUT_DIR, "deals.json");
            fs.writeFileSync(outputPath, JSON.stringify(result, null, 2));
            console.log(`\n💾 Full results saved to ${outputPath}`);

            // Update scan count in DB
            const db = loadDb(config);
            db.stats.totalScans++;
            db.stats.lastScanAt = new Date().toISOString();
            saveDb(db);

            console.log(
                `\n📊 Summary: Scanned ${result.marketsScanned} markets, found ${result.dealsFound} research-backed deals`
            );
            break;
        }

        case "invest": {
            const result = await discoverAndResearch(config);
            const wallet = loadWallet(config);

            console.log(`\n💼 Wallet Balance: $${wallet.currentBalance.toFixed(2)}`);

            const maxDeals = parseInt(process.argv[3] || "3");
            const amountPerDeal = parseFloat(process.argv[4] || "50");

            const positions = autoInvest(
                wallet,
                result.topDeals,
                maxDeals,
                amountPerDeal,
                config
            );
            console.log(`\n✅ Opened ${positions.length} new positions (research-backed)`);

            // Update scan count in DB
            const db = loadDb(config);
            db.stats.totalScans++;
            db.stats.lastScanAt = new Date().toISOString();
            saveDb(db);

            // Save deal results
            if (!fs.existsSync(OUTPUT_DIR)) {
                fs.mkdirSync(OUTPUT_DIR, { recursive: true });
            }
            fs.writeFileSync(
                path.join(OUTPUT_DIR, "deals.json"),
                JSON.stringify(result, null, 2)
            );
            break;
        }

        // ============================================
        // NEW: Top Trader Discovery
        // ============================================

        case "traders": {
            const result = await discoverFromTradersAndResearch(config);

            if (!fs.existsSync(OUTPUT_DIR)) {
                fs.mkdirSync(OUTPUT_DIR, { recursive: true });
            }
            fs.writeFileSync(
                path.join(OUTPUT_DIR, "trader_deals.json"),
                JSON.stringify(result, null, 2)
            );
            console.log(`\n💾 Trader deals saved to ${path.join(OUTPUT_DIR, "trader_deals.json")}`);
            break;
        }

        // ============================================
        // NEW: Full Pipeline (Both Sources)
        // ============================================

        case "full": {
            const result = await fullDiscoveryPipeline(config);
            const wallet = loadWallet(config);

            console.log(`\n💼 Wallet Balance: $${wallet.currentBalance.toFixed(2)}`);

            const maxDeals = parseInt(process.argv[3] || "5");
            const amountPerDeal = parseFloat(process.argv[4] || "50");

            const positions = autoInvest(
                wallet,
                result.topDeals,
                maxDeals,
                amountPerDeal,
                config
            );
            console.log(`\n✅ Opened ${positions.length} new positions from full pipeline`);

            if (!fs.existsSync(OUTPUT_DIR)) {
                fs.mkdirSync(OUTPUT_DIR, { recursive: true });
            }
            fs.writeFileSync(
                path.join(OUTPUT_DIR, "full_deals.json"),
                JSON.stringify(result, null, 2)
            );
            break;
        }

        // ============================================
        // NEW: Search Markets in DB
        // ============================================

        case "search": {
            const query = process.argv.slice(3).join(" ");
            if (!query) {
                console.log("💡 Usage: npx tsx src/index.ts search <query>");
                console.log("   Example: search Trump");
                break;
            }

            const db = loadDb(config);
            const results = searchMarkets(db, query);
            console.log(`\n🔍 Found ${results.length} markets matching "${query}":\n`);

            for (const m of results.slice(0, 20)) {
                const infoIcon = m.isInformationDriven ? "✅" : "❌";
                console.log(`  ${infoIcon} ${m.question}`);
                console.log(`     Source: ${m.source} | Vol: $${m.volume24hr.toLocaleString()} | Liq: $${m.liquidityNum.toLocaleString()}`);
                if (m.informationNote) {
                    console.log(`     📝 ${m.informationNote}`);
                }
                console.log();
            }
            break;
        }

        // ============================================
        // Existing Commands (unchanged)
        // ============================================

        case "portfolio": {
            await showPortfolio(config);
            break;
        }

        case "close": {
            const posId = process.argv[3];
            if (!posId) {
                const db = loadDb(config);
                const open = getOpenTrades(db);
                if (open.length === 0) {
                    console.log("\n📭 No open positions to close");
                } else {
                    console.log("\n📋 Open positions you can close:");
                    for (const t of open) {
                        const pnlStr = t.pnl >= 0 ? `+$${t.pnl.toFixed(2)}` : `-$${Math.abs(t.pnl).toFixed(2)}`;
                        console.log(
                            `  ${t.id} | ${t.question.slice(0, 40)}... | ${t.outcome} | ${pnlStr}`
                        );
                    }
                    console.log("\n💡 Usage: npx tsx src/index.ts close <position-id>");
                }
            } else {
                const wallet = loadWallet(config);
                closePosition(wallet, posId, config);
            }
            break;
        }

        case "trades": {
            const db = loadDb(config);
            const all = getAllTrades(db);
            console.log(`\n📜 Trade History (${all.length} total):\n`);

            for (const t of all) {
                const statusIcon = t.status === "open" ? "🟢" : t.status === "closed" ? "⚪" : "🏁";
                const pnlStr = t.pnl >= 0 ? `+$${t.pnl.toFixed(2)}` : `-$${Math.abs(t.pnl).toFixed(2)}`;
                const pnlPctStr = `${t.pnlPercent >= 0 ? "+" : ""}${t.pnlPercent.toFixed(1)}%`;
                const snapshots = t.priceHistory.length;

                console.log(
                    `${statusIcon} ${t.question.slice(0, 45)}`
                );
                console.log(
                    `   ${t.outcome} | Entry: ${(t.entryPrice * 100).toFixed(1)}¢ → Now: ${(t.currentPrice * 100).toFixed(1)}¢ | ` +
                    `$${t.amount.toFixed(0)} invested | ${pnlStr} (${pnlPctStr}) | ${snapshots} snapshots`
                );
                if (t.llmReasoning) {
                    console.log(`   💡 ${t.llmReasoning.slice(0, 80)}`);
                }
                if (t.closedAt) {
                    console.log(`   📅 Closed: ${new Date(t.closedAt).toLocaleString()}`);
                }
                console.log();
            }
            break;
        }

        case "history": {
            const tradeId = process.argv[3];
            if (!tradeId) {
                console.log("💡 Usage: npx tsx src/index.ts history <position-id>");
                break;
            }

            const history = getTradeHistory(tradeId);
            if (history.length === 0) {
                console.log("📭 No price history found for this trade");
                break;
            }

            const db = loadDb(config);
            const trade = db.trades.find((t) => t.id === tradeId);
            console.log(`\n📈 Price History: ${trade?.question.slice(0, 50) || tradeId}`);
            console.log(`   ${trade?.outcome || "?"} | Entry: ${((trade?.entryPrice || 0) * 100).toFixed(1)}¢\n`);

            console.log("  " + "Time".padEnd(22) + "Price".padEnd(10) + "P&L".padEnd(14) + "Change");
            console.log("  " + "─".repeat(55));

            for (let i = 0; i < history.length; i++) {
                const s = history[i];
                const time = new Date(s.timestamp).toLocaleString();
                const price = `${(s.price * 100).toFixed(1)}¢`.padEnd(10);
                const pnl = `${s.pnl >= 0 ? "+" : ""}$${s.pnl.toFixed(2)} (${s.pnlPercent >= 0 ? "+" : ""}${s.pnlPercent.toFixed(1)}%)`.padEnd(14);
                let change = "";
                if (i > 0) {
                    const diff = s.price - history[i - 1].price;
                    change = diff > 0 ? `📈 +${(diff * 100).toFixed(1)}¢` : diff < 0 ? `📉 ${(diff * 100).toFixed(1)}¢` : `➡️  0.0¢`;
                }
                console.log(`  ${time.padEnd(22)}${price}${pnl}${change}`);
            }
            break;
        }

        case "arb": {
            const arbResult = await scanForArbitrage(
                parseInt(process.argv[3] || "50"),
                parseFloat(process.argv[4] || "0.01")
            );

            if (!fs.existsSync(OUTPUT_DIR)) {
                fs.mkdirSync(OUTPUT_DIR, { recursive: true });
            }
            fs.writeFileSync(
                path.join(OUTPUT_DIR, "arb.json"),
                JSON.stringify(arbResult, null, 2)
            );
            console.log(`\n💾 Arb results saved to ${path.join(OUTPUT_DIR, "arb.json")}`);

            const arbDb = loadDb(config);
            arbDb.stats.totalScans++;
            arbDb.stats.lastScanAt = new Date().toISOString();
            saveDb(arbDb);
            break;
        }

        case "help":
        default: {
            console.log(`
Usage: npx tsx src/index.ts <command>

🔍 Discovery + Research (NEW):
  scan / discover       Discover markets → LLM filter → Tavily research
  invest [n] [amount]   Discover + research + auto-invest in top N deals
  traders               Discover deals from top trader positions + research
  full [n] [amount]     Full pipeline: market scan + top traders + research + invest
  search <query>        Search markets stored in DB
  research-condition <id>  Research a specific market by conditionId
  invest-condition <id> <amount> <outcome>  Invest in a specific market

📊 Portfolio & Trades:
  portfolio             Show demo wallet positions & P&L
  trades                Show all trade history from database
  history <id>          Show detailed price history for a specific trade
  close [id]            Close a position (shows list if no id given)

🔄 Arbitrage:
  arb [limit] [gap]     Scan for sum-to-one arbitrage opportunities

⚡ Price Tracking:
  npx tsx src/watcher.ts              Run once, update all positions
  npx tsx src/watcher.ts --daemon     Run every 5 min continuously
  npx tsx src/wsWatcher.ts            Real-time WebSocket price feed
`);
            break;
        }
    }
}

main().catch((error) => {
    console.error("\n❌ Fatal error:", error.message);
    if (error.response) {
        console.error("  API response:", error.response.status, error.response.data);
    }
    process.exit(1);
});
