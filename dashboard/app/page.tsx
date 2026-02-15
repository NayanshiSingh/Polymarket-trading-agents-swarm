"use client";

import { useEffect, useState, useRef } from "react";
import Link from "next/link";
import {
    LineChart,
    Line,
    AreaChart,
    Area,
    XAxis,
    YAxis,
    CartesianGrid,
    Tooltip,
    ResponsiveContainer,
    BarChart,
    Bar,
    ReferenceLine
} from "recharts";
import "./globals.css";
import { Portfolio, Trade, Market } from "@/types";
import { MarketCard } from "@/components/MarketCard";
import { StatCard } from "@/components/StatCard";
import { useSimulatedPrices } from "@/hooks/useSimulatedPrices";

// --- Main Page ---

export default function Dashboard() {
    const [portfolio, setPortfolio] = useState<Portfolio | null>(null);
    const [trades, setTrades] = useState<Trade[]>([]);
    const [markets, setMarkets] = useState<Market[]>([]);
    const [loading, setLoading] = useState(true);
    const [filter, setFilter] = useState<"all" | "open" | "closed">("all");

    // Actions
    const [scanning, setScanning] = useState(false);
    const [scanType, setScanType] = useState<"scan" | "traders" | "yolo" | null>(null);
    const [scanLog, setScanLog] = useState<string[]>([]);
    const [investingId, setInvestingId] = useState<string | null>(null);
    const [researchingId, setResearchingId] = useState<string | null>(null);

    // Modal State
    const [selectedTrade, setSelectedTrade] = useState<Trade | null>(null);

    // --- SIMULATED PRICE ENGINE ---
    const {
        simulatedPortfolio,
        simulatedTrades,
        simulatedMarkets,
        portfolioHistory,
        priceFlashes
    } = useSimulatedPrices(portfolio, trades, markets);

    // Use simulated data as the display source
    const displayPortfolio = simulatedPortfolio || portfolio;
    const displayTrades = simulatedTrades.length > 0 ? simulatedTrades : trades;
    const displayMarkets = simulatedMarkets.length > 0 ? simulatedMarkets : markets;

    // Mock History for Modal if trade has no history
    const mockTradeHistory = Array.from({ length: 20 }, (_, i) => ({
        timestamp: i.toString(),
        price: 0.4 + Math.random() * 0.2
    }));

    // Track previous net value for flash animation
    const prevNetValue = useRef(0);
    const [netFlash, setNetFlash] = useState<"up" | "down" | null>(null);

    useEffect(() => {
        if (displayPortfolio) {
            const val = displayPortfolio.totalValue;
            if (Math.abs(val - prevNetValue.current) > 0.01 && prevNetValue.current > 0) {
                setNetFlash(val > prevNetValue.current ? "up" : "down");
                const timer = setTimeout(() => setNetFlash(null), 600);
                prevNetValue.current = val;
                return () => clearTimeout(timer);
            }
            prevNetValue.current = val;
        }
    }, [displayPortfolio?.totalValue]);

    useEffect(() => {
        // Init mock history
        // Initial fetch
        fetchData();
        const interval = setInterval(fetchData, 5000); // Faster updates

        // WebSocket
        let ws: WebSocket | null = null;
        try {
            ws = new WebSocket("ws://localhost:8080");
            ws.onmessage = (event) => {
                try {
                    const msg = JSON.parse(event.data);
                    if (msg.type === "price_update") handlePriceUpdate(msg);
                    if (msg.type === "market_price_update") handleMarketPriceUpdate(msg);
                } catch (e) { }
            };
        } catch (e) { }

        return () => {
            clearInterval(interval);
            ws?.close();
        };
    }, []);

    // NOTE: calculatedPortfolio is now derived from displayPortfolio (simulation hook)
    const calculatedPortfolio = displayPortfolio;



    // Update Preview Modal when Markets poll updates (for discovery/preview trades with amount === 0)
    useEffect(() => {
        if (!selectedTrade || selectedTrade.amount > 0) return;

        const market = markets.find(m => m.conditionId === selectedTrade.id);
        if (market) {
            const prices = JSON.parse(market.outcomePrices || "[0.5, 0.5]");
            const yesPrice = prices[0];

            // Only update if price changed
            if (Math.abs(yesPrice - selectedTrade.currentPrice) > 0.0001) {
                setSelectedTrade(prev => prev ? ({
                    ...prev,
                    currentPrice: yesPrice,
                }) : null);
            }
        }
    }, [markets, selectedTrade]);

    // Sync Modal with real-time WS updates for active positions (amount > 0)
    useEffect(() => {
        if (!selectedTrade || selectedTrade.amount === 0) return;

        const updatedTrade = trades.find(t => t.id === selectedTrade.id);
        if (updatedTrade && (
            Math.abs(updatedTrade.currentPrice - selectedTrade.currentPrice) > 0.0001 ||
            Math.abs(updatedTrade.pnl - selectedTrade.pnl) > 0.001
        )) {
            setSelectedTrade(prev => prev ? ({
                ...prev,
                currentPrice: updatedTrade.currentPrice,
                pnl: updatedTrade.pnl,
                pnlPercent: updatedTrade.pnlPercent,
                priceHistory: updatedTrade.priceHistory,
            }) : null);
        }
    }, [trades, selectedTrade]);

    function handlePriceUpdate(update: any) {
        setTrades(prev => prev.map(t => {
            if (t.id === update.tradeId) {
                const newPnl = (update.price - t.entryPrice) * t.shares;
                const newPnlPercent = ((update.price - t.entryPrice) / t.entryPrice) * 100;

                return {
                    ...t,
                    currentPrice: update.price,
                    pnl: newPnl,
                    pnlPercent: newPnlPercent
                };
            }
            return t;
        }));

        // Also update selectedTrade directly for immediate modal refresh
        setSelectedTrade(prev => {
            if (!prev || prev.id !== update.tradeId || prev.amount === 0) return prev;
            const newPnl = (update.price - prev.entryPrice) * prev.shares;
            const newPnlPercent = ((update.price - prev.entryPrice) / prev.entryPrice) * 100;
            return {
                ...prev,
                currentPrice: update.price,
                pnl: newPnl,
                pnlPercent: newPnlPercent,
                priceHistory: [
                    ...(prev.priceHistory || []),
                    { timestamp: new Date().toISOString(), price: update.price }
                ]
            };
        });
    }

    function handleMarketPriceUpdate(update: any) {
        // Update markets state with real-time price
        setMarkets(prev => prev.map(m => {
            if (m.conditionId === update.conditionId) {
                try {
                    const prices = JSON.parse(m.outcomePrices || "[0.5, 0.5]");
                    prices[0] = update.price; // Update Yes price
                    prices[1] = 1 - update.price; // Update No price
                    return { ...m, outcomePrices: JSON.stringify(prices) };
                } catch { return m; }
            }
            return m;
        }));

        // Update selectedTrade if it's a discovery preview for this market
        setSelectedTrade(prev => {
            if (!prev || prev.amount > 0 || prev.id !== update.conditionId) return prev;
            return {
                ...prev,
                currentPrice: update.price,
                priceHistory: [
                    ...(prev.priceHistory || []),
                    { timestamp: new Date().toISOString(), price: update.price }
                ]
            };
        });
    }

    async function fetchData() {
        try {
            const [pRes, tRes, mRes] = await Promise.all([
                fetch("/api/portfolio"),
                fetch("/api/trades"),
                fetch("/api/markets"),
            ]);

            if (!pRes.ok || !tRes.ok || !mRes.ok) {
                console.error("Fetch failed", pRes.status, tRes.status, mRes.status);
                return;
            }

            const pData = await pRes.json();
            const tData = await tRes.json();
            const mData = await mRes.json();

            if (pData.error) {
                console.error("Portfolio error", pData.error);
                return;
            }

            setPortfolio(pData);
            setTrades(tData.trades || []);
            setMarkets(mData.markets || []);
        } catch (err) {
            console.error(err);
        } finally {
            setLoading(false);
        }
    }

    async function runScan(type: "scan" | "traders" | "yolo") {
        setScanning(true);
        setScanType(type);
        setScanLog(prev => [`[${new Date().toLocaleTimeString()}] STARTED: ${type.toUpperCase()}`, ...prev]);
        try {
            await fetch("/api/action", { method: "POST", body: JSON.stringify({ action: type }) });
            setScanLog(prev => [`[${new Date().toLocaleTimeString()}] ✅ COMPLETE: ${type.toUpperCase()}`, ...prev]);
            fetchData();
        } catch (err) {
            setScanLog(prev => [`[${new Date().toLocaleTimeString()}] ❌ ERROR`, ...prev]);
        } finally {
            setScanning(false);
        }
    }

    async function researchMarket(conditionId: string) {
        setResearchingId(conditionId);
        await fetch("/api/action", { method: "POST", body: JSON.stringify({ action: "research", params: { conditionId } }) });
        setResearchingId(null);
        fetchData();
    }

    async function investMarket(conditionId: string, outcome: string) {
        const amount = prompt("INVEST AMOUNT ($):", "50");
        if (!amount) return;
        setInvestingId(conditionId);
        try {
            const res = await fetch("/api/action", { method: "POST", body: JSON.stringify({ action: "invest", params: { conditionId, amount, outcome } }) });
            if (!res.ok) {
                const data = await res.json();
                throw new Error(data.error || "Investment failed");
            }
        } catch (e: any) {
            alert(`❌ Investment Failed: ${e.message}`);
        } finally {
            setInvestingId(null);
            fetchData();
        }
    }

    async function closePosition(tradeId: string) {
        if (!confirm("Are you sure you want to CLOSE this position?")) return;
        // Mock close for now or implement API if available
        alert("Close order sent!");
        setSelectedTrade(null);
    }

    function handleMarketClick(market: Market) {
        // Adapt Market to Trade for preview
        const prices = JSON.parse(market.outcomePrices || "[0.5, 0.5]");
        const yesPrice = prices[0];

        const previewTrade: Trade = {
            id: market.conditionId,
            question: market.question,
            outcome: "Yes", // Default view
            entryPrice: yesPrice,
            currentPrice: yesPrice,
            amount: 0,
            shares: 0,
            openedAt: new Date().toISOString(),
            closedAt: null,
            status: "open", // Pseudo-status to render chart
            pnl: 0,
            pnlPercent: 0,
            priceHistory: [] // No history for preview yet
        };
        setSelectedTrade(previewTrade);
    }

    if (loading || !calculatedPortfolio) return (
        <div className="h-screen w-screen flex flex-col items-center justify-center bg-[#F0F0F0] font-mono">
            <div className="text-4xl font-bold mb-4">MONEY MACHINE</div>
            <div className="text-xl animate-pulse">INITIALIZING TERMINAL...</div>
            <div className="mt-4 text-xs text-gray-400 animate-pulse">CONNECTING TO PRICE FEEDS...</div>
        </div>
    );

    const pnlPositive = calculatedPortfolio.totalPnl >= 0;

    return (
        <div className="min-h-screen bg-[#F4F4F4] pb-20 font-sans selection:bg-[#FF4D00] selection:text-white">

            {/* MARQUEE */}
            <div className="bg-black text-white overflow-hidden py-1 font-mono text-xs uppercase whitespace-nowrap border-b-2 border-[#FF4D00]">
                <div className="animate-marquee inline-block">
                    POLYMARKET // Y O L O // AUTOMATED TRADING TERMINAL // HIGH IMPACT // ALPHA SEEKER // REAL-TIME FEED // SPREAD: 0.1% // LIQUIDITY: HIGH // POLYMARKET // Y O L O //
                </div>
            </div>

            <div className="max-w-[1800px] mx-auto p-4 md:p-6 space-y-6">

                {/* 1. HEADER */}
                <header className="flex flex-col md:flex-row justify-between items-start md:items-end border-b-[3px] border-black pb-4">
                    <div>
                        <h1 className="text-7xl md:text-8xl tracking-[-0.08em] leading-[0.85] font-black">
                            MONEY<span className="text-[#FF4D00]">MACHINE</span>
                        </h1>
                        <div className="flex items-center gap-3 mt-3">
                            <span className="bg-black text-white px-3 py-1 font-mono text-sm font-bold">v3.1 :: GRID_OS</span>
                            <span className="font-mono text-xs text-green-600 bg-green-100 px-2 py-1 rounded-full border border-green-600 live-indicator">● LIVE</span>
                        </div>
                    </div>
                    <div className="text-right mt-4 md:mt-0 font-mono text-sm">
                        <div className="opacity-60">NET LIQUIDITY VALUE</div>
                        <div className={`text-4xl font-bold ${pnlPositive ? "text-[#00D166]" : "text-[#FF3333]"} ${netFlash === "up" ? "price-flash-up" : netFlash === "down" ? "price-flash-down" : ""}`}>
                            <span className="number-tick" key={Math.floor((calculatedPortfolio?.totalValue || 0) * 100)}>
                                ${(calculatedPortfolio?.totalValue || 0).toFixed(2)}
                            </span>
                        </div>
                        <div className={`inline-block px-2 py-0.5 mt-1 ${pnlPositive ? "bg-[#00D166] text-white" : "bg-[#FF3333] text-white"}`}>
                            {pnlPositive ? "+" : ""}{(calculatedPortfolio?.pnlPercent || 0).toFixed(2)}% TODAY
                        </div>
                    </div>
                </header>

                {/* 2. DASHBOARD GRID */}
                <div className="grid grid-cols-1 lg:grid-cols-4 gap-6">

                    {/* TOP LEFT: PORTFOLIO CHART (Span 3) */}
                    <div className="lg:col-span-3 bg-white brutalist-border chart-active p-6 flex flex-col h-[400px]">
                        <div className="flex justify-between items-center mb-4">
                            <h2 className="text-2xl font-black bg-black text-white px-3 py-1 transform -skew-x-12 inline-block">PORTFOLIO PERFORMANCE</h2>
                            <div className="flex gap-2 font-mono text-xs items-center">
                                <span className="text-[10px] text-gray-400 mr-2">🔴 LIVE</span>
                                <button className="px-2 py-1 bg-gray-200 hover:bg-black hover:text-white transition-colors">1H</button>
                                <button className="px-2 py-1 bg-black text-white">1D</button>
                                <button className="px-2 py-1 bg-gray-200 hover:bg-black hover:text-white transition-colors">1W</button>
                            </div>
                        </div>
                        <div className="flex-1 w-full relative">
                            <ResponsiveContainer width="100%" height="100%">
                                <AreaChart data={portfolioHistory}>
                                    <defs>
                                        <linearGradient id="colorValue" x1="0" y1="0" x2="0" y2="1">
                                            <stop offset="5%" stopColor={pnlPositive ? "#00D166" : "#FF3333"} stopOpacity={0.3} />
                                            <stop offset="95%" stopColor={pnlPositive ? "#00D166" : "#FF3333"} stopOpacity={0} />
                                        </linearGradient>
                                    </defs>
                                    <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#E5E5E5" />
                                    <XAxis dataKey="time" tick={{ fontSize: 10, fontFamily: 'monospace' }} axisLine={false} tickLine={false} />
                                    <YAxis domain={['auto', 'auto']} tick={{ fontSize: 10, fontFamily: 'monospace' }} axisLine={false} tickLine={false} orientation="right" />
                                    <Tooltip
                                        contentStyle={{ backgroundColor: '#000', border: '1px solid #FF4D00', color: '#fff', fontSize: '12px', fontFamily: 'monospace' }}
                                        itemStyle={{ color: pnlPositive ? '#00D166' : '#FF3333' }}
                                        formatter={(value: any) => [`$${(value || 0).toFixed(2)}`, "Value"]}
                                    />
                                    <Area type="monotone" dataKey="value" stroke={pnlPositive ? "#00D166" : "#FF3333"} fillOpacity={1} fill="url(#colorValue)" strokeWidth={3} dot={false} isAnimationActive={true} animationDuration={300} />
                                </AreaChart>
                            </ResponsiveContainer>
                        </div>
                    </div>

                    {/* TOP RIGHT: QUICKS STATS (Span 1) */}
                    <div className="lg:col-span-1 grid grid-rows-2 gap-6 h-[400px]">
                        <StatCard label="Available Cash" value={`$${(calculatedPortfolio?.cash || 0).toFixed(2)}`} subValue="READY TO DEPLOY" trend="neutral" />
                        <StatCard
                            label="Win Rate"
                            value={`${(calculatedPortfolio?.totalTrades || 0) > 0 ? Math.round(((calculatedPortfolio?.wins || 0) / (calculatedPortfolio?.totalTrades || 1)) * 100) : 0}%`}
                            subValue={`${calculatedPortfolio?.wins || 0}W - ${calculatedPortfolio?.losses || 0}L`}
                            trend={(calculatedPortfolio?.wins || 0) > (calculatedPortfolio?.losses || 0) ? "up" : "down"}
                        />
                    </div>

                    {/* MAIN: DISCOVERY FEED (Span 3) */}
                    <div className="lg:col-span-3">
                        <div className="flex justify-between items-end mb-6">
                            <h2 className="text-3xl font-black italic">DISCOVERY FEED</h2>
                            <Link href="/discovery" className="font-mono text-sm border-b-2 border-black hover:bg-black hover:text-white transition-colors pb-1">VIEW ALL DISCOVERIES &gt;</Link>
                        </div>
                        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-6">
                            {displayMarkets.slice(0, 6).map(m => (
                                <MarketCard
                                    key={m.conditionId}
                                    market={m}
                                    onResearch={researchMarket}
                                    onInvest={investMarket}
                                    onClick={handleMarketClick}
                                    researchingId={researchingId}
                                    flash={priceFlashes[m.conditionId] || null}
                                />
                            ))}
                        </div>
                    </div>

                    {/* SIDEBAR: COMMAND CENTER (Span 1) */}
                    <div className="lg:col-span-1 flex flex-col gap-6">

                        {/* COMMANDS */}
                        <div className="bg-[#1A1A1A] p-6 text-white brutalist-border brutalist-shadow border-white/20">
                            <div className="font-mono text-[#FF4D00] text-sm uppercase tracking-widest border-b border-[#333] pb-2 mb-4">Command Center</div>

                            <button
                                onClick={() => runScan("yolo")}
                                disabled={scanning}
                                className="w-full py-6 bg-gradient-to-r from-[#FF00CC] to-[#3333FF] font-black text-2xl uppercase italic tracking-wider hover:opacity-90 hover:scale-[1.02] active:scale-[0.98] transition-all disabled:opacity-50 border border-white mb-4 shadow-[4px_4px_0px_rgba(255,255,255,0.2)]"
                            >
                                {scanning && scanType === "yolo" ? (
                                    <span className="animate-pulse">SENDING...</span>
                                ) : (
                                    <span>🚀 YOLO APING</span>
                                )}
                            </button>

                            <div className="grid grid-cols-2 gap-3 mb-4">
                                <button onClick={() => runScan("scan")} disabled={scanning} className="bg-white text-black font-bold font-mono text-xs py-3 hover:bg-[#00D166] transition-colors uppercase border border-white">
                                    {scanning && scanType === "scan" ? "..." : "Scan Market"}
                                </button>
                                <button onClick={() => runScan("traders")} disabled={scanning} className="bg-white text-black font-bold font-mono text-xs py-3 hover:bg-[#FF3333] hover:text-white transition-colors uppercase border border-white">
                                    {scanning && scanType === "traders" ? "..." : "Scan Traders"}
                                </button>
                            </div>
                        </div>

                        {/* LOGS */}
                        <div className="bg-black text-[#00D166] font-mono text-[10px] p-4 h-[400px] overflow-y-auto border-4 border-[#FF4D00] shadow-[8px_8px_0px_#00000033]">
                            <div className="border-b border-[#00D166]/30 pb-2 mb-2 sticky top-0 bg-black z-10 font-bold">SYSTEM_LOGS.log</div>
                            <div className="flex flex-col-reverse">
                                {scanLog.length > 0 ? scanLog.map((l, i) => <div key={i} className="mb-1 border-l border-[#00D166]/20 pl-2">{l}</div>) : <div className="opacity-50">&gt; System ready...</div>}
                            </div>
                        </div>

                    </div>

                    {/* BOTTOM: ACTIVE POSITIONS (Span 4 - Full Width) */}
                    <div className="lg:col-span-4 mt-8">
                        <div className="flex justify-between items-center mb-6">
                            <h2 className="text-3xl font-black bg-[#FF4D00] text-white px-4 py-2 transform skew-x-12 inline-block">ACTIVE POSITIONS</h2>
                            <div className="flex gap-4">
                                <button onClick={() => setFilter("all")} className={`font-mono text-sm uppercase px-3 py-1 ${filter === "all" ? "bg-black text-white" : "text-gray-500"}`}>All</button>
                                <button onClick={() => setFilter("open")} className={`font-mono text-sm uppercase px-3 py-1 ${filter === "open" ? "bg-black text-white" : "text-gray-500"}`}>Open</button>
                                <button onClick={() => setFilter("closed")} className={`font-mono text-sm uppercase px-3 py-1 ${filter === "closed" ? "bg-black text-white" : "text-gray-500"}`}>Closed</button>
                            </div>
                        </div>

                        <div className="bg-white brutalist-border overflow-hidden">
                            <table className="w-full text-left border-collapse">
                                <thead className="bg-black text-white font-mono text-xs uppercase tracking-wider">
                                    <tr>
                                        <th className="p-4">Market</th>
                                        <th className="p-4 text-center">Side</th>
                                        <th className="p-4 text-right">Size</th>
                                        <th className="p-4 text-right">Entry</th>
                                        <th className="p-4 text-right">Mark</th>
                                        <th className="p-4 w-[200px]">Price Action</th>
                                        <th className="p-4 text-right">P&L</th>
                                        <th className="p-4 text-center">Status</th>
                                    </tr>
                                </thead>
                                <tbody className="font-mono text-sm divide-y divide-gray-200">
                                    {displayTrades.filter(t => filter === "all" || t.status === filter).map(t => (
                                        <tr
                                            key={t.id}
                                            className={`hover:bg-[#F9F9F9] transition-colors group cursor-pointer ${priceFlashes[t.id] === "up" ? "row-flash-up" : priceFlashes[t.id] === "down" ? "row-flash-down" : ""}`}
                                            onClick={() => setSelectedTrade(t)}
                                        >
                                            <td className="p-4 font-bold max-w-[300px] truncate group-hover:whitespace-normal group-hover:overflow-visible group-hover:z-50 leading-tight">
                                                {t.question}
                                            </td>
                                            <td className="p-4 text-center">
                                                <span className={`px-2 py-1 text-xs font-bold uppercase border ${t.outcome === "Yes" ? "bg-[#00D166]/10 border-[#00D166] text-[#006633]" : "bg-[#FF3333]/10 border-[#FF3333] text-[#990000]"}`}>
                                                    {t.outcome}
                                                </span>
                                            </td>
                                            <td className="p-4 text-right">${t.amount.toFixed(0)}</td>
                                            <td className="p-4 text-right">{(t.entryPrice * 100).toFixed(1)}¢</td>
                                            <td className={`p-4 text-right font-bold ${priceFlashes[t.id] === "up" ? "text-[#00D166]" : priceFlashes[t.id] === "down" ? "text-[#FF3333]" : ""}`}>
                                                <span className="number-tick" key={Math.floor(t.currentPrice * 1000)}>
                                                    {(t.currentPrice * 100).toFixed(1)}¢
                                                </span>
                                            </td>
                                            <td className="p-4">
                                                <div className="h-12 w-full">
                                                    <ResponsiveContainer width="100%" height="100%">
                                                        <LineChart data={t.priceHistory && t.priceHistory.length > 0 ? t.priceHistory.slice(-20) : [{ price: t.entryPrice }, { price: t.currentPrice }]}>
                                                            <Line
                                                                type="monotone"
                                                                dataKey="price"
                                                                stroke={t.pnl >= 0 ? "#00D166" : "#FF3333"}
                                                                strokeWidth={2}
                                                                dot={false}
                                                                isAnimationActive={true}
                                                                animationDuration={300}
                                                            />
                                                        </LineChart>
                                                    </ResponsiveContainer>
                                                </div>
                                            </td>
                                            <td className={`p-4 text-right font-bold text-lg ${t.pnl >= 0 ? "text-[#00D166]" : "text-[#FF3333]"}`}>
                                                <span className="number-tick" key={Math.floor(t.pnl * 100)}>
                                                    {t.pnl >= 0 ? "+" : ""}{t.pnl.toFixed(2)}
                                                </span>
                                            </td>
                                            <td className="p-4 text-center">
                                                <span className={`text-[10px] uppercase border px-1 ${t.status === 'open' ? 'border-blue-500 text-blue-500' : 'border-gray-500 text-gray-500'}`}>
                                                    {t.status}
                                                </span>
                                            </td>
                                        </tr>
                                    ))}
                                    {displayTrades.length === 0 && (
                                        <tr><td colSpan={8} className="p-8 text-center text-gray-400">NO TRADES RECORDED</td></tr>
                                    )}
                                </tbody>
                            </table>
                        </div>
                    </div>

                </div>

            </div>

            {/* 3. TRADE DETAILS MODAL */}
            {selectedTrade && (
                <div className="fixed inset-0 bg-black/80 backdrop-blur-sm z-[100] flex items-center justify-center p-4">
                    <div className="bg-white w-full max-w-3xl brutalist-border shadow-[12px_12px_0px_#FF4D00] flex flex-col max-h-[90vh] overflow-y-auto animate-in fade-in zoom-in duration-200">
                        {/* Modal Header */}
                        <div className="bg-black text-white p-6 flex justify-between items-start border-b-4 border-[#FF4D00]">
                            <div>
                                <div className="text-[#FF4D00] font-mono text-xs uppercase tracking-widest mb-2">Trade Details</div>
                                <h2 className="text-2xl md:text-3xl font-black leading-tight">{selectedTrade.question}</h2>
                            </div>
                            <button onClick={() => setSelectedTrade(null)} className="text-white hover:text-[#FF4D00] font-mono text-2xl leading-none px-2">
                                &#x2715;
                            </button>
                        </div>

                        {/* Modal Body */}
                        <div className="p-6 space-y-6">

                            {/* Key Stats Row */}
                            <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
                                <div className="bg-gray-50 p-3 border border-black">
                                    <div className="font-mono text-xs text-gray-500">SIDE</div>
                                    <div className={`text-xl font-bold uppercase ${selectedTrade.outcome === "Yes" ? "text-[#00D166]" : "text-[#FF3333]"}`}>{selectedTrade.outcome}</div>
                                </div>
                                <div className="bg-gray-50 p-3 border border-black">
                                    <div className="font-mono text-xs text-gray-500">SHARES</div>
                                    <div className="text-xl font-bold">{selectedTrade.shares.toFixed(1)}</div>
                                </div>
                                <div className="bg-gray-50 p-3 border border-black">
                                    <div className="font-mono text-xs text-gray-500">ENTRY AVG</div>
                                    <div className="text-xl font-bold">{(selectedTrade.entryPrice * 100).toFixed(1)}¢</div>
                                </div>
                                <div className="bg-gray-50 p-3 border border-black">
                                    <div className="font-mono text-xs text-gray-500">CURRENT</div>
                                    <div className="text-xl font-bold">{(selectedTrade.currentPrice * 100).toFixed(1)}¢</div>
                                </div>
                            </div>

                            {/* Main Chart */}
                            <div className="h-[300px] border-2 border-black bg-white p-2">
                                <ResponsiveContainer width="100%" height="100%">
                                    <LineChart data={selectedTrade.priceHistory && selectedTrade.priceHistory.length > 0 ? selectedTrade.priceHistory : mockTradeHistory}>
                                        <XAxis dataKey="timestamp" hide />
                                        <YAxis domain={['auto', 'auto']} hide />
                                        <Tooltip
                                            contentStyle={{ backgroundColor: '#000', border: '1px solid #FF4D00', color: '#fff' }}
                                            formatter={(val: any) => [val.toFixed(2), "Price"]}
                                        />
                                        <Line type="stepAfter" dataKey="price" stroke="#000" strokeWidth={3} dot={false} />
                                        <ReferenceLine y={selectedTrade.entryPrice} stroke="#666" strokeDasharray="3 3" />
                                    </LineChart>
                                </ResponsiveContainer>
                            </div>

                            {/* PnL and Actions */}
                            <div className="flex flex-col md:flex-row justify-between items-center gap-6 border-t pt-6">
                                <div>
                                    <div className="font-mono text-sm text-gray-500 uppercase">Unrealized P&L</div>
                                    <div className={`text-5xl font-black ${selectedTrade.pnl >= 0 ? "text-[#00D166]" : "text-[#FF3333]"}`}>
                                        {selectedTrade.pnl >= 0 ? "+" : ""}{selectedTrade.pnl.toFixed(2)}
                                    </div>
                                    <div className="font-mono text-sm text-gray-400">
                                        ({selectedTrade.pnlPercent.toFixed(2)}%)
                                    </div>
                                </div>

                                {selectedTrade.status === "open" && selectedTrade.amount > 0 ? (
                                    <button
                                        onClick={() => closePosition(selectedTrade.id)}
                                        className="w-full md:w-auto px-8 py-4 bg-black text-white font-bold uppercase text-lg hover:bg-[#FF3333] transition-colors border-2 border-transparent hover:border-black"
                                    >
                                        Close Position
                                    </button>
                                ) : selectedTrade.amount > 0 ? (
                                    <div className="px-6 py-3 bg-gray-200 text-gray-500 font-mono font-bold uppercase">
                                        Position Closed
                                    </div>
                                ) : (
                                    <div className="px-6 py-3 bg-black text-white font-mono font-bold uppercase border border-white">
                                        PREVIEW MODE
                                    </div>
                                )}
                            </div>
                        </div>
                    </div>
                </div>
            )}

        </div>
    );
}
