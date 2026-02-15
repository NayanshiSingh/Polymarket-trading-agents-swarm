// ============================================
// LLM Scorer — OpenRouter Deal Analysis
// ============================================
//
// Two modes:
//   1. filterInformationDriven() — LLM picks ONLY deals that are
//      information-driven (predictable with news/web research)
//   2. scoreDealsBatch() — legacy scoring (kept for fallback)
//

import { OpenRouter } from "@openrouter/sdk";
import type { MarketAnalysis, ScoredDeal, BotConfig } from "../types.js";
import { parseOutcomePrices } from "../api/gamma.js";

let openrouter: OpenRouter | null = null;

function getClient(config: BotConfig): OpenRouter {
    if (!openrouter) {
        openrouter = new OpenRouter({
            apiKey: config.openrouterApiKey,
        });
    }
    return openrouter;
}

// ============================================
// NEW: Information-Driven Deal Filter
// ============================================

export interface FilteredDeal {
    dealIndex: number;
    dealNumber: number;
    question: string;
    informationNote: string;  // what info would help predict this
}

/**
 * LLM filter: given a batch of deals, return ONLY the ones
 * whose outcomes can be predicted with the right news/information.
 *
 * This is the key change — instead of scoring everything,
 * we only pick deals where web research gives us an edge.
 */
export async function filterInformationDriven(
    deals: MarketAnalysis[],
    config: BotConfig
): Promise<{ filtered: MarketAnalysis[]; notes: Map<string, string> }> {
    const client = getClient(config);

    const dealsDesc = deals
        .map((d, i) => {
            const prices = parseOutcomePrices(d.market);
            return [
                `Deal #${i + 1}:`,
                `  Question: ${d.market.question}`,
                `  Yes Price: ${(prices.yes * 100).toFixed(1)}¢ | No Price: ${(prices.no * 100).toFixed(1)}¢`,
                `  24h Volume: $${(d.market.volume24hr || 0).toLocaleString()}`,
                `  End Date: ${d.market.endDate || "Unknown"}`,
                `  Description: ${(d.market.description || "").slice(0, 200)}`,
            ].join("\n");
        })
        .join("\n\n");

    const systemPrompt = `You are a prediction market analyst. Your job is to identify which deals are INFORMATION-DRIVEN — meaning their outcome can be predicted if you have the right news, data, or context.

INFORMATION-DRIVEN deals include:
- Political events (elections, nominations, policy decisions)
- Economic data (interest rates, GDP, unemployment)
- Sports outcomes (matches, tournaments)
- Corporate decisions (mergers, earnings, product launches)
- Geopolitical events (treaties, conflicts, diplomatic meetings)
- Scientific/regulatory decisions (FDA approvals, court rulings)

NOT information-driven (EXCLUDE these):
- Pure crypto price predictions ("Will BTC hit $X?")
- Random events with no researchable context
- Far-future speculative events with no current indicators
- Markets that are already >85¢ or <15¢ (saturated, low reward)

IMPORTANT: Prioritize deals with prices between 20¢ and 80¢. We are looking for HIGH REWARD opportunities (40-60% profit potential), not safe 3% returns.

Respond ONLY with valid JSON in this exact format:
{
    "selectedDeals": [
        {
            "dealNumber": 1,
            "informationNote": "Recent Fed meeting minutes and economic data can predict this"
        }
    ]
}

Select at most 8-10 deals. Only pick deals where real-world research would give a trading edge.`;

    const userPrompt = `Review these ${deals.length} Polymarket deals and select ONLY the information-driven ones:\n\n${dealsDesc}`;

    try {
        console.log("  🤖 Sending deals to LLM for information-driven filtering...");

        const completion = await client.chat.send({
            model: config.llmModel,
            messages: [
                { role: "system", content: systemPrompt },
                { role: "user", content: userPrompt },
            ],
            temperature: 0.2,
        });

        const content = (completion as any).choices?.[0]?.message?.content || "";
        const jsonMatch = content.match(/\{[\s\S]*\}/);

        if (!jsonMatch) {
            console.warn("  ⚠️  LLM returned non-JSON — using fallback (top 10 by volume)");
            return fallbackFilter(deals);
        }

        const parsed = JSON.parse(jsonMatch[0]);
        const selected: FilteredDeal[] = parsed.selectedDeals || [];

        const filtered: MarketAnalysis[] = [];
        const notes = new Map<string, string>();

        for (const sel of selected) {
            const idx = sel.dealNumber - 1;
            if (idx >= 0 && idx < deals.length) {
                filtered.push(deals[idx]);
                notes.set(deals[idx].market.conditionId, sel.informationNote);
            }
        }

        console.log(`  ✅ LLM selected ${filtered.length}/${deals.length} information-driven deals`);
        return { filtered, notes };
    } catch (error: any) {
        console.error("  ❌ LLM filtering failed:", error.message);
        return fallbackFilter(deals);
    }
}

function fallbackFilter(deals: MarketAnalysis[]): { filtered: MarketAnalysis[]; notes: Map<string, string> } {
    // Fallback: pick top 10 by volume, exclude extreme prices
    const filtered = deals
        .filter((d) => {
            const prices = parseOutcomePrices(d.market);
            // Strict filter: 15c to 85c (avoid >85c saturated deals)
            return prices.yes > 0.15 && prices.yes < 0.85;
        })
        .sort((a, b) => (b.market.volume24hr || 0) - (a.market.volume24hr || 0))
        .slice(0, 10);

    return { filtered, notes: new Map() };
}

// ============================================
// LEGACY: Batch Scoring (kept for compatibility)
// ============================================

/**
 * Use LLM to score and rank a batch of deals.
 * Returns the deals with llmScore and llmReasoning filled in.
 */
export async function scoreDealsBatch(
    deals: MarketAnalysis[],
    config: BotConfig
): Promise<ScoredDeal[]> {
    const client = getClient(config);

    const dealsDesc = deals
        .map((d, i) => {
            const prices = parseOutcomePrices(d.market);
            return [
                `Deal #${i + 1}:`,
                `  Question: ${d.market.question}`,
                `  Yes Price: ${(prices.yes * 100).toFixed(1)}¢ | No Price: ${(prices.no * 100).toFixed(1)}¢`,
                `  24h Volume: $${(d.market.volume24hr || 0).toLocaleString()}`,
                `  Liquidity: $${(d.market.liquidityNum || 0).toLocaleString()}`,
                `  Spread: ${d.orderBook ? (d.orderBook.spread * 100).toFixed(1) + "¢" : "N/A"}`,
                `  Top Traders Holding: ${d.topTraderOverlap} (bias: ${d.topTraderBias || "None"})`,
                `  End Date: ${d.market.endDate || "Unknown"}`,
                `  Description: ${(d.market.description || "").slice(0, 200)}`,
            ].join("\n");
        })
        .join("\n\n");

    const systemPrompt = `You are a Polymarket trading analyst bot. Your job is to analyze prediction market deals and score them based on investment potential.

For each deal, provide:
1. A score from 1-10 (10 = amazing opportunity, 1 = avoid)
2. A recommended outcome: "Yes" or "No"
3. A confidence level: "High", "Medium", or "Low"
4. A brief 1-2 sentence reasoning

Respond ONLY with valid JSON in this exact format:
{
  "scores": [
    {
      "dealNumber": 1,
      "score": 7,
      "recommendedOutcome": "Yes",
      "confidence": "High",
      "reasoning": "Strong volume with clear market bias and tight spread..."
    }
  ]
}

Scoring criteria:
- High volume & liquidity = more reliable market
- Tight spread = better entry/exit
- If top traders are buying one side heavily, that's a signal
- Prices near 50¢ have the most upside potential
- Prices near extremes (>90¢ or <10¢) have limited upside but high confidence
- Consider the question topic and how knowable the outcome is`;

    const userPrompt = `Analyze these ${deals.length} Polymarket deals and score each one:\n\n${dealsDesc}`;

    try {
        console.log("  🤖 Sending deals to LLM for scoring...");

        const completion = await client.chat.send({
            model: config.llmModel,
            messages: [
                { role: "system", content: systemPrompt },
                { role: "user", content: userPrompt },
            ],
            temperature: 0.3,
        });

        const content =
            (completion as any).choices?.[0]?.message?.content || "";

        const jsonMatch = content.match(/\{[\s\S]*\}/);
        if (!jsonMatch) {
            console.warn("  ⚠️  LLM returned non-JSON response, using fallback scoring");
            return deals.map((d, i) => createFallbackScore(d, i));
        }

        const parsed = JSON.parse(jsonMatch[0]);
        const scores = parsed.scores || [];

        return deals.map((d, i) => {
            const llmResult = scores.find(
                (s: any) => s.dealNumber === i + 1
            );
            if (llmResult) {
                return {
                    rank: 0,
                    market: d.market,
                    orderBook: d.orderBook,
                    topTraderOverlap: d.topTraderOverlap,
                    topTraderBias: d.topTraderBias,
                    score: computeCompositeScore(d, llmResult.score),
                    llmScore: llmResult.score,
                    llmReasoning: llmResult.reasoning,
                    recommendedOutcome: llmResult.recommendedOutcome || "Yes",
                    confidence: llmResult.confidence || "Medium",
                };
            }
            return createFallbackScore(d, i);
        });
    } catch (error: any) {
        console.error("  ❌ LLM scoring failed:", error.message);
        console.log("  📊 Using algorithmic scoring fallback...");
        return deals.map((d, i) => createFallbackScore(d, i));
    }
}

/**
 * Compute a composite score (0-100) combining market data + LLM score.
 */
function computeCompositeScore(
    deal: MarketAnalysis,
    llmScore: number
): number {
    const prices = parseOutcomePrices(deal.market);

    const vol = deal.market.volume24hr || 0;
    const volumeScore = Math.min(25, (vol / 100000) * 25);

    const liq = deal.market.liquidityNum || 0;
    const liquidityScore = Math.min(20, (liq / 200000) * 20);

    const spread = deal.orderBook?.spread ?? 0.1;
    const spreadScore = Math.max(0, 15 - spread * 100);

    const priceDist = Math.abs(prices.yes - 0.5);
    const priceScore = 15 * (1 - priceDist * 2);

    const traderScore = Math.min(10, deal.topTraderOverlap * 3);

    const llmAdjusted = (llmScore / 10) * 15;

    return Math.round(
        volumeScore +
        liquidityScore +
        spreadScore +
        priceScore +
        traderScore +
        llmAdjusted
    );
}

function createFallbackScore(
    deal: MarketAnalysis,
    _index: number
): ScoredDeal {
    const prices = parseOutcomePrices(deal.market);
    const fallbackLlm = 5;

    return {
        rank: 0,
        market: deal.market,
        orderBook: deal.orderBook,
        topTraderOverlap: deal.topTraderOverlap,
        topTraderBias: deal.topTraderBias,
        score: computeCompositeScore(deal, fallbackLlm),
        llmScore: null,
        llmReasoning: "LLM scoring unavailable — using algorithmic score only",
        recommendedOutcome: prices.yes > prices.no ? "Yes" : "No",
        confidence: "Low",
    };
}
