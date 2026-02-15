export interface Portfolio {
    cash: number;
    positionValue: number;
    totalValue: number;
    totalPnl: number;
    pnlPercent: number;
    initialBalance: number;
    openPositions: number;
    closedPositions: number;
    totalTrades: number;
    wins: number;
    losses: number;
    lastUpdated: string;
}

export interface Trade {
    id: string;
    question: string;
    outcome: string;
    entryPrice: number;
    currentPrice: number;
    amount: number;
    shares: number;
    openedAt: string;
    closedAt: string | null;
    status: "open" | "closed" | "resolved";
    pnl: number;
    pnlPercent: number;
    priceHistory: { timestamp: string; price: number }[];
}

export interface Market {
    conditionId: string;
    question: string;
    volume24hr: number;
    liquidityNum: number;
    outcomePrices: string; // JSON string
    researchResult: {
        recommendedOutcome: string;
        confidence: string;
        reasoning: string;
    } | null;
}
