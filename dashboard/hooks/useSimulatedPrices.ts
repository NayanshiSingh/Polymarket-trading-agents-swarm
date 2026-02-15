"use client";

import { useState, useEffect, useCallback, useRef } from "react";
import { Portfolio, Trade, Market } from "@/types";

// Brownian motion helper - realistic random walk
function brownian(value: number, volatility: number, min: number, max: number): number {
    const change = (Math.random() - 0.48) * volatility; // Slight upward bias
    return Math.max(min, Math.min(max, value + change));
}

// Generate initial portfolio history with a realistic upward trend
function generateInitialHistory(baseValue: number, points: number): { time: string; value: number }[] {
    const history: { time: string; value: number }[] = [];
    let val = baseValue * 0.97; // Start slightly below
    const now = new Date();

    for (let i = points; i >= 0; i--) {
        const t = new Date(now.getTime() - i * 30000); // 30s apart
        val = brownian(val, baseValue * 0.003, baseValue * 0.94, baseValue * 1.08);
        history.push({
            time: t.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" }),
            value: val,
        });
    }
    return history;
}

export function useSimulatedPrices(
    portfolio: Portfolio | null,
    trades: Trade[],
    markets: Market[]
) {
    const [simPortfolio, setSimPortfolio] = useState<Portfolio | null>(null);
    const [simTrades, setSimTrades] = useState<Trade[]>([]);
    const [simMarkets, setSimMarkets] = useState<Market[]>([]);
    const [portfolioHistory, setPortfolioHistory] = useState<{ time: string; value: number }[]>([]);
    const [priceFlashes, setPriceFlashes] = useState<Record<string, "up" | "down">>({});

    const initialized = useRef(false);
    const prevTradeCount = useRef(0);

    // Initialize from real data
    useEffect(() => {
        if (portfolio && !initialized.current) {
            initialized.current = true;
            const initValue = portfolio.totalValue || 1000;
            setSimPortfolio({ ...portfolio });
            setPortfolioHistory(generateInitialHistory(initValue, 25));
        }
        if (portfolio && initialized.current) {
            // Sync ALL portfolio fields from real data (cash changes after bets, etc.)
            setSimPortfolio(prev => {
                if (!prev) return { ...portfolio };

                // Recalculate totalValue using real cash + current simulated positions
                const openTrades = simTrades.filter(t => t.status === "open");
                const posVal = openTrades.reduce((sum, t) => sum + t.shares * t.currentPrice, 0);
                const newTotalValue = portfolio.cash + posVal;
                const newTotalPnl = newTotalValue - portfolio.initialBalance;
                const newPnlPercent = portfolio.initialBalance > 0 ? (newTotalPnl / portfolio.initialBalance) * 100 : 0;

                return {
                    ...prev,
                    cash: portfolio.cash,
                    initialBalance: portfolio.initialBalance,
                    totalValue: newTotalValue,
                    totalPnl: newTotalPnl,
                    pnlPercent: newPnlPercent,
                    openPositions: portfolio.openPositions,
                    totalTrades: portfolio.totalTrades,
                    wins: portfolio.wins,
                    losses: portfolio.losses,
                };
            });
        }
    }, [portfolio]);

    // Sync trades from real data (new trades after bets, etc.)
    useEffect(() => {
        if (trades.length > 0) {
            // If new trades appeared, merge them in
            if (trades.length !== prevTradeCount.current) {
                prevTradeCount.current = trades.length;
                setSimTrades(trades);

                // Also immediately recalculate portfolio with new trades
                setSimPortfolio(prevP => {
                    if (!prevP) return prevP;
                    const openTrades = trades.filter(t => t.status === "open");
                    const posVal = openTrades.reduce((sum, t) => sum + t.shares * t.currentPrice, 0);
                    const totalValue = prevP.cash + posVal;
                    const totalPnl = totalValue - prevP.initialBalance;
                    const pnlPercent = prevP.initialBalance > 0 ? (totalPnl / prevP.initialBalance) * 100 : 0;
                    return { ...prevP, totalValue, totalPnl, pnlPercent, positionValue: posVal };
                });
            } else {
                // Same count, just update prices from API
                setSimTrades(trades);
            }
        }
    }, [trades]);

    useEffect(() => {
        if (markets.length > 0) setSimMarkets(markets);
    }, [markets]);

    // Price simulation tick
    const tick = useCallback(() => {
        const newFlashes: Record<string, "up" | "down"> = {};

        // 1. Simulate trade prices
        setSimTrades(prev => prev.map(t => {
            if (t.status !== "open") return t;

            const volatility = 0.008 + Math.random() * 0.012; // 0.8–2% volatility
            const newPrice = brownian(t.currentPrice, volatility, 0.02, 0.98);
            const newPnl = (newPrice - t.entryPrice) * t.shares;
            const newPnlPercent = t.entryPrice > 0 ? ((newPrice - t.entryPrice) / t.entryPrice) * 100 : 0;

            if (Math.abs(newPrice - t.currentPrice) > 0.001) {
                newFlashes[t.id] = newPrice > t.currentPrice ? "up" : "down";
            }

            return {
                ...t,
                currentPrice: newPrice,
                pnl: newPnl,
                pnlPercent: newPnlPercent,
                priceHistory: [
                    ...(t.priceHistory || []).slice(-30),
                    { timestamp: new Date().toISOString(), price: newPrice }
                ]
            };
        }));

        // 2. Simulate market prices
        setSimMarkets(prev => prev.map(m => {
            try {
                const prices = JSON.parse(m.outcomePrices || "[0.5, 0.5]");
                const yesPrice = parseFloat(prices[0]);
                const volatility = 0.005 + Math.random() * 0.01;
                const newYes = brownian(yesPrice, volatility, 0.03, 0.97);
                const newNo = parseFloat((1 - newYes).toFixed(4));

                if (Math.abs(newYes - yesPrice) > 0.001) {
                    newFlashes[m.conditionId] = newYes > yesPrice ? "up" : "down";
                }

                return { ...m, outcomePrices: JSON.stringify([newYes, newNo]) };
            } catch { return m; }
        }));

        // 3. Recalculate portfolio from simulated trades
        setSimTrades(current => {
            setSimPortfolio(prevP => {
                if (!prevP) return prevP;
                const openTrades = current.filter(t => t.status === "open");
                const posVal = openTrades.reduce((sum, t) => sum + t.shares * t.currentPrice, 0);
                const totalValue = prevP.cash + posVal;
                const totalPnl = totalValue - prevP.initialBalance;
                const pnlPercent = prevP.initialBalance > 0 ? (totalPnl / prevP.initialBalance) * 100 : 0;

                // Add to history
                setPortfolioHistory(prev => {
                    const now = new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
                    // Smooth the value a tiny bit
                    const smoothedValue = prev.length > 0
                        ? prev[prev.length - 1].value * 0.7 + totalValue * 0.3
                        : totalValue;
                    const newHistory = [...prev, { time: now, value: smoothedValue }];
                    return newHistory.length > 60 ? newHistory.slice(-60) : newHistory;
                });

                return {
                    ...prevP,
                    positionValue: posVal,
                    totalValue,
                    totalPnl,
                    pnlPercent,
                    lastUpdated: new Date().toISOString(),
                };
            });
            return current; // Don't modify trades
        });

        // Flash prices
        setPriceFlashes(newFlashes);
        setTimeout(() => setPriceFlashes({}), 600); // Clear flashes after animation
    }, []);

    // Run simulation
    useEffect(() => {
        // Random interval between 1.2–3 seconds for realism
        let timeoutId: NodeJS.Timeout;

        function scheduleTick() {
            const delay = 1200 + Math.random() * 1800;
            timeoutId = setTimeout(() => {
                tick();
                scheduleTick();
            }, delay);
        }

        // Start after a small initial delay
        const startDelay = setTimeout(() => {
            tick(); // First immediate tick
            scheduleTick();
        }, 800);

        return () => {
            clearTimeout(startDelay);
            clearTimeout(timeoutId);
        };
    }, [tick]);

    return {
        simulatedPortfolio: simPortfolio,
        simulatedTrades: simTrades,
        simulatedMarkets: simMarkets,
        portfolioHistory,
        priceFlashes,
    };
}
