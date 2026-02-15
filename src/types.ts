// ============================================
// Polymarket Deal Finder Bot — Type Definitions
// ============================================

// --- Gamma API Types ---

export interface GammaMarket {
    id: string;
    question: string;
    conditionId: string;
    slug: string;
    endDate: string;
    description: string;
    outcomes: string;           // JSON string like '["Yes","No"]'
    outcomePrices: string;      // JSON string like '[0.65, 0.35]'
    volume: number;
    volume24hr: number;
    liquidityNum: number;
    active: boolean;
    closed: boolean;
    clobTokenIds: string;       // JSON string of token IDs
    bestBid: number;
    bestAsk: number;
    lastTradePrice: number;
    spread: number;
    oneDayPriceChange: number;
    tags?: string[];
    image?: string;
    icon?: string;
}

export interface GammaEvent {
    id: string;
    title: string;
    slug: string;
    description: string;
    startDate: string;
    endDate: string;
    markets: GammaMarket[];
    volume: number;
    liquidity: number;
    tags?: string[];
    image?: string;
}

// --- CLOB API Types ---

export interface OrderBookEntry {
    price: string;
    size: string;
}

export interface OrderBook {
    bids: OrderBookEntry[];
    asks: OrderBookEntry[];
    market: string;
    asset_id: string;
    hash: string;
    timestamp: string;
}

export interface OrderBookSummary {
    tokenId: string;
    midpoint: number;
    bestBid: number;
    bestAsk: number;
    spread: number;
    bidDepth: number;   // total bid volume
    askDepth: number;   // total ask volume
}

// --- Data API Types ---

export interface LeaderboardEntry {
    address: string;
    rank: number;
    displayName: string;
    pnl: number;
    volume: number;
    positions: number;
    marketsTraded: number;
}

export interface TraderPosition {
    conditionId: string;
    title: string;
    outcome: string;
    outcomeIndex: number;
    size: number;
    avgPrice: number;
    curPrice: number;
    asset: string;          // token ID
    initialValue: number;
    currentValue: number;
    percentPnl: number;
}

export interface TraderActivity {
    type: string;
    title: string;
    outcome: string;
    outcomeIndex: number;
    side: string;
    size: number;
    price: number;
    timestamp: string;
    conditionId: string;
    asset: string;
}

// --- Scoring / Deal Types ---

export interface MarketAnalysis {
    market: GammaMarket;
    orderBook: OrderBookSummary | null;
    topTraderOverlap: number;  // how many top traders hold this
    topTraderBias: string;     // "Yes" or "No" - what majority bet on
    source: "market-scan" | "top-trader" | "both";
}

export interface ScoredDeal {
    rank: number;
    market: GammaMarket;
    orderBook: OrderBookSummary | null;
    topTraderOverlap: number;
    topTraderBias: string;
    score: number;               // composite score 0-100
    llmScore: number | null;     // LLM score 1-10
    llmReasoning: string | null; // LLM explanation
    recommendedOutcome: string;  // "Yes" or "No"
    confidence: string;          // "High", "Medium", "Low"
    researchResult?: ResearchResult | null;
}

// --- Research Agent Types ---

export interface ResearchSource {
    url: string;
    title: string;
    snippet: string;
}

export interface ResearchResult {
    query: string;
    sources: ResearchSource[];
    summary: string;
    recommendedOutcome: string;
    confidence: string;
    reasoning: string;
    searchedAt: string;
}

// --- Market DB Record ---

export interface MarketRecord {
    conditionId: string;
    marketId: string;
    question: string;
    slug: string;
    endDate: string;
    outcomePrices: string;
    volume: number;
    volume24hr: number;
    liquidityNum: number;
    clobTokenIds: string;
    source: "market-scan" | "top-trader" | "both";
    isInformationDriven: boolean;
    informationNote: string | null;
    firstSeenAt: string;
    lastUpdatedAt: string;
    orderBook: OrderBookSummary | null;
    researchResult: ResearchResult | null;
}

// --- Demo Wallet Types ---

export interface DemoPosition {
    id: string;
    marketId: string;
    conditionId: string;
    tokenId: string;
    question: string;
    outcome: string;       // "Yes" or "No"
    entryPrice: number;    // price when we "bought"
    currentPrice: number;  // latest price
    amount: number;        // dollars invested
    shares: number;        // amount / entryPrice
    openedAt: string;      // ISO timestamp
    status: "open" | "closed" | "resolved";
    resolvedOutcome?: string;
    pnl: number;           // unrealized or realized P&L
    pnlPercent: number;
}

export interface WalletState {
    initialBalance: number;
    currentBalance: number;  // cash available (not in positions)
    positions: DemoPosition[];
    closedPositions: DemoPosition[];
    totalDeposited: number;
    totalPnl: number;
    totalPnlPercent: number;
    lastUpdated: string;
}

export interface DealFinderResult {
    timestamp: string;
    marketsScanned: number;
    dealsFound: number;
    topDeals: ScoredDeal[];
    topTraders: LeaderboardEntry[];
    source: "market-scan" | "top-trader" | "combined";
}

// --- Config ---

export interface BotConfig {
    openrouterApiKey: string;
    tavilyApiKey: string;
    llmModel: string;
    minVolume24h: number;
    minLiquidity: number;
    maxSpread: number;
    marketsToScan: number;
    topTradersCount: number;
    initialBalance: number;

    // Safety
    maxOrderSizeUsd: number;
    maxTotalExposureUsd: number;
    maxPositionSizePerMarket: number;
    minLiquidityRequired: number;
    maxSpreadTolerance: number;
}

export function loadConfig(): BotConfig {
    return {
        openrouterApiKey: process.env.OPENROUTER_API_KEY || "",
        tavilyApiKey: process.env.TAVILY_API_KEY || "",
        llmModel: process.env.LLM_MODEL || "arcee-ai/trinity-large-preview:free",
        minVolume24h: Number(process.env.MIN_VOLUME_24H) || 5000,
        minLiquidity: Number(process.env.MIN_LIQUIDITY) || 10000,
        maxSpread: Number(process.env.MAX_SPREAD) || 0.15,
        marketsToScan: Number(process.env.MARKETS_TO_SCAN) || 100,
        topTradersCount: Number(process.env.TOP_TRADERS_COUNT) || 10,
        initialBalance: Number(process.env.INITIAL_BALANCE) || 1000,

        // Safety Defaults
        maxOrderSizeUsd: Number(process.env.MAX_ORDER_SIZE_USD) || 50,
        maxTotalExposureUsd: Number(process.env.MAX_TOTAL_EXPOSURE_USD) || 500,
        maxPositionSizePerMarket: Number(process.env.MAX_POSITION_SIZE_PER_MARKET) || 100,
        minLiquidityRequired: Number(process.env.MIN_LIQUIDITY_REQUIRED) || 5000,
        maxSpreadTolerance: Number(process.env.MAX_SPREAD_TOLERANCE) || 0.05,
    };
}

