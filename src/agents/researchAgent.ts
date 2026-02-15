// ============================================
// Research Agent — Tavily-Powered Deal Analysis
// ============================================
//
// For each information-driven deal selected by the LLM filter,
// this agent:
//   1. Searches the web via Tavily for latest news/context
//   2. Sends the research to LLM to make an informed decision
//   3. Returns which outcome to bet on + confidence + reasoning
//

import { tavily } from "@tavily/core";
import { OpenRouter } from "@openrouter/sdk";
import type {
    BotConfig,
    MarketAnalysis,
    ScoredDeal,
    ResearchResult,
    ResearchSource,
} from "../types.js";
import { parseOutcomePrices } from "../api/gamma.js";

let openrouter: OpenRouter | null = null;

function getClient(config: BotConfig): OpenRouter {
    if (!openrouter) {
        openrouter = new OpenRouter({ apiKey: config.openrouterApiKey });
    }
    return openrouter;
}

/**
 * Research a single deal using Tavily web search + LLM analysis.
 */
async function researchDeal(
    deal: MarketAnalysis,
    config: BotConfig
): Promise<ResearchResult | null> {
    const question = deal.market.question;
    const description = deal.market.description || "";

    // Build a smart search query
    const searchQuery = buildSearchQuery(question, description);

    try {
        // --- Step 1: Tavily Web Search ---
        const client = tavily({ apiKey: config.tavilyApiKey });
        const searchResult = await client.search(searchQuery, {
            searchDepth: "advanced",
            maxResults: 5,
        });

        const sources: ResearchSource[] = (searchResult.results || [])
            .slice(0, 5)
            .map((r: any) => ({
                url: r.url || "",
                title: r.title || "",
                snippet: (r.content || "").slice(0, 500),
            }));

        // If Tavily gave us a direct answer, use it as context
        const tavilySummary = searchResult.answer || "";

        if (sources.length === 0) {
            console.log(`    ⚠️  No search results for: "${question.slice(0, 50)}..."`);
            return null;
        }

        console.log(`    📰 Found ${sources.length} sources for: "${question.slice(0, 50)}..."`);

        // --- Step 2: LLM Analysis with Research Context ---
        const prices = parseOutcomePrices(deal.market);
        const llmClient = getClient(config);

        const researchContext = sources
            .map((s, i) => `[${i + 1}] ${s.title}\n    ${s.snippet}`)
            .join("\n\n");

        const systemPrompt = `You are a prediction market research analyst. You have been given a Polymarket deal and web research about it. Your job is to analyze the research and make a SPECIFIC recommendation.

You MUST respond with valid JSON in this exact format:
{
    "recommendedOutcome": "Yes" or "No",
    "confidence": "High", "Medium", or "Low",
    "reasoning": "2-3 sentence explanation citing specific facts from the research"
}

Rules:
- Base your recommendation ONLY on facts from the research, not speculation
- If the evidence strongly supports one outcome, give "High" confidence
- If the evidence is mixed or unclear, give "Low" confidence  
- Cite specific facts, dates, or quotes from the research in your reasoning
- Consider the current market price — is the market already pricing in this information?`;

        const userPrompt = `## Prediction Market Deal
**Question:** ${question}
**Description:** ${description.slice(0, 300)}
**Current Prices:** Yes: ${(prices.yes * 100).toFixed(1)}¢ | No: ${(prices.no * 100).toFixed(1)}¢
**End Date:** ${deal.market.endDate || "Unknown"}

## Web Research Results
${tavilySummary ? `**Summary:** ${tavilySummary}\n\n` : ""}**Sources:**
${researchContext}

Based on this research, which outcome should I bet on and why?`;

        const completion = await llmClient.chat.send({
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
            console.log(`    ⚠️  LLM returned non-JSON for research analysis`);
            return {
                query: searchQuery,
                sources,
                summary: tavilySummary,
                recommendedOutcome: prices.yes > prices.no ? "Yes" : "No",
                confidence: "Low",
                reasoning: "Research collected but LLM analysis failed — using market price bias",
                searchedAt: new Date().toISOString(),
            };
        }

        const parsed = JSON.parse(jsonMatch[0]);

        return {
            query: searchQuery,
            sources,
            summary: tavilySummary,
            recommendedOutcome: parsed.recommendedOutcome || "Yes",
            confidence: parsed.confidence || "Medium",
            reasoning: parsed.reasoning || "No reasoning provided",
            searchedAt: new Date().toISOString(),
        };
    } catch (error: any) {
        console.error(`    ❌ Research failed for "${question.slice(0, 40)}...":`, error.message);
        return null;
    }
}

/**
 * Research a batch of deals — the main entry point.
 * Takes deals that the LLM filter has selected as information-driven
 * and researches each one via Tavily + LLM.
 */
export async function researchDeals(
    deals: MarketAnalysis[],
    config: BotConfig
): Promise<ScoredDeal[]> {
    if (!config.tavilyApiKey) {
        console.warn("  ⚠️  No TAVILY_API_KEY set — skipping web research");
        return deals.map((d, i) => fallbackDeal(d, i));
    }

    console.log(`\n🔬 Researching ${deals.length} information-driven deals...`);

    const scoredDeals: ScoredDeal[] = [];

    for (let i = 0; i < deals.length; i++) {
        const deal = deals[i];
        console.log(`\n  📖 [${i + 1}/${deals.length}] Researching: "${deal.market.question.slice(0, 60)}..."`);

        const research = await researchDeal(deal, config);

        if (research) {
            const prices = parseOutcomePrices(deal.market);
            const score = computeResearchScore(deal, research);

            scoredDeals.push({
                rank: 0,
                market: deal.market,
                orderBook: deal.orderBook,
                topTraderOverlap: deal.topTraderOverlap,
                topTraderBias: deal.topTraderBias,
                score,
                llmScore: confidenceToScore(research.confidence),
                llmReasoning: research.reasoning,
                recommendedOutcome: research.recommendedOutcome,
                confidence: research.confidence,
                researchResult: research,
            });

            console.log(`    ✅ Recommendation: ${research.recommendedOutcome} (${research.confidence} confidence)`);
            console.log(`    💡 ${research.reasoning.slice(0, 100)}...`);
        } else {
            scoredDeals.push(fallbackDeal(deal, i));
        }

        // Rate limit between research calls
        if (i < deals.length - 1) {
            await sleep(1000);
        }
    }

    // Sort by score and assign ranks
    scoredDeals.sort((a, b) => b.score - a.score);
    return scoredDeals.map((d, i) => ({ ...d, rank: i + 1 }));
}

/**
 * Build a search query from the market question.
 */
function buildSearchQuery(question: string, description: string): string {
    // Clean up the question for better search results
    let query = question
        .replace(/^Will\s+/i, "")
        .replace(/\?$/, "")
        .trim();

    // Add context from description if short
    if (query.length < 30 && description) {
        const descWords = description.split(" ").slice(0, 10).join(" ");
        query += " " + descWords;
    }

    // Add "latest news" to get recent results
    query += " latest news 2026";

    return query;
}

/**
 * Compute score based on research quality + market fundamentals.
 */
function computeResearchScore(
    deal: MarketAnalysis,
    research: ResearchResult
): number {
    const prices = parseOutcomePrices(deal.market);

    // Research confidence (0-30)
    const confScore = research.confidence === "High" ? 30
        : research.confidence === "Medium" ? 18
            : 8;

    // Source quality (0-20) — more sources = better
    const sourceScore = Math.min(20, research.sources.length * 5);

    // Volume score (0-20)
    const vol = deal.market.volume24hr || 0;
    const volumeScore = Math.min(20, (vol / 100000) * 20);

    // Liquidity score (0-15)
    const liq = deal.market.liquidityNum || 0;
    const liquidityScore = Math.min(15, (liq / 200000) * 15);

    // Price opportunity (0-15) — closer to 50¢ = more upside
    const priceDist = Math.abs(prices.yes - 0.5);
    const priceScore = 15 * (1 - priceDist * 2);

    return Math.round(confScore + sourceScore + volumeScore + liquidityScore + priceScore);
}

function confidenceToScore(confidence: string): number {
    switch (confidence) {
        case "High": return 9;
        case "Medium": return 6;
        case "Low": return 3;
        default: return 5;
    }
}

function fallbackDeal(deal: MarketAnalysis, index: number): ScoredDeal {
    const prices = parseOutcomePrices(deal.market);
    return {
        rank: index + 1,
        market: deal.market,
        orderBook: deal.orderBook,
        topTraderOverlap: deal.topTraderOverlap,
        topTraderBias: deal.topTraderBias,
        score: 30,
        llmScore: null,
        llmReasoning: "Research unavailable — no Tavily results",
        recommendedOutcome: prices.yes > prices.no ? "Yes" : "No",
        confidence: "Low",
        researchResult: null,
    };
}

function sleep(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
}
