"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Market } from "@/types";
import { MarketCard } from "@/components/MarketCard";
import "../globals.css";

// Mock Top Trader Signal
interface TraderSignal {
    id: string;
    trader: string;
    action: "BOUGHT" | "SOLD";
    amount: number;
    marketQuestion: string;
    outcome: string;
    timestamp: string;
}

const MOCK_SIGNALS: TraderSignal[] = [
    { id: "1", trader: "0x7a...9f21 (Whale)", action: "BOUGHT", amount: 50000, marketQuestion: "Will Bitcoin hit $100k in 2024?", outcome: "Yes", timestamp: "2m ago" },
    { id: "2", trader: "PolymarketGod", action: "SOLD", amount: 12000, marketQuestion: "Will the Fed cut rates in March?", outcome: "No", timestamp: "5m ago" },
    { id: "3", trader: "AlphaSeeker", action: "BOUGHT", amount: 2500, marketQuestion: "Startship launch successful?", outcome: "Yes", timestamp: "8m ago" },
];

export default function DiscoveryPage() {
    const [markets, setMarkets] = useState<Market[]>([]);
    const [loading, setLoading] = useState(true);
    const [researchingId, setResearchingId] = useState<string | null>(null);
    const [filter, setFilter] = useState<"all" | "high-vol" | "high-prob">("all");

    useEffect(() => {
        fetchMarkets();
        const interval = setInterval(fetchMarkets, 10000);
        return () => clearInterval(interval);
    }, []);

    async function fetchMarkets() {
        try {
            const res = await fetch("/api/markets");
            const data = await res.json();
            setMarkets(data.markets || []);
        } catch (err) {
            console.error(err);
        } finally {
            setLoading(false);
        }
    }

    async function researchMarket(conditionId: string) {
        setResearchingId(conditionId);
        await fetch("/api/action", { method: "POST", body: JSON.stringify({ action: "research", params: { conditionId } }) });
        setResearchingId(null);
        fetchMarkets();
    }

    async function investMarket(conditionId: string, outcome: string) {
        const amount = prompt("INVEST AMOUNT ($):", "50");
        if (!amount) return;
        await fetch("/api/action", { method: "POST", body: JSON.stringify({ action: "invest", params: { conditionId, amount, outcome } }) });
        fetchMarkets();
    }

    const filteredMarkets = markets.filter(m => {
        if (filter === "high-vol") return m.volume24hr > 10000;
        if (filter === "high-prob") {
            const prices = JSON.parse(m.outcomePrices || "[0.5, 0.5]");
            return prices[0] > 0.7 || prices[1] > 0.7;
        }
        return true;
    });

    if (loading) return (
        <div className="h-screen w-screen flex flex-col items-center justify-center bg-[#F0F0F0] font-mono">
            <div className="text-xl animate-pulse">LOADING DISCOVERY FEED...</div>
        </div>
    );

    return (
        <div className="min-h-screen bg-[#F4F4F4] pb-20 font-sans">

            {/* Header */}
            <header className="bg-black text-white p-6 sticky top-0 z-50 border-b-4 border-[#FF4D00]">
                <div className="max-w-[1800px] mx-auto flex justify-between items-center">
                    <Link href="/" className="hover:opacity-80 transition-opacity">
                        <h1 className="text-2xl font-black italic tracking-tighter">
                            MONEY<span className="text-[#FF4D00]">MACHINE</span> // DISCOVERY
                        </h1>
                    </Link>
                    <Link href="/" className="font-mono text-sm border border-white px-4 py-2 hover:bg-white hover:text-black transition-colors uppercase">
                        &larr; Back to Terminal
                    </Link>
                </div>
            </header>

            <div className="max-w-[1800px] mx-auto p-4 md:p-8 space-y-12">

                {/* 1. TOP TRADER SIGNALS */}
                <section>
                    <h2 className="text-4xl font-black mb-6 bg-[#00D166] text-black inline-block px-4 py-2 transform -skew-x-6">
                        SMART MONEY SIGNALS 🐋
                    </h2>
                    <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                        {MOCK_SIGNALS.map(s => (
                            <div key={s.id} className="bg-black text-white p-5 brutalist-shadow border-2 border-white/20 flex flex-col gap-2">
                                <div className="flex justify-between items-center font-mono text-xs text-gray-400">
                                    <span>{s.timestamp}</span>
                                    <span className="text-[#FF4D00]">{s.trader}</span>
                                </div>
                                <div className="text-lg font-bold leading-tight my-1">
                                    {s.marketQuestion}
                                </div>
                                <div className="mt-auto flex justify-between items-center border-t border-white/20 pt-3">
                                    <span className={`font-mono font-bold ${s.action === "BOUGHT" ? "text-[#00D166]" : "text-[#FF3333]"}`}>
                                        {s.action} {s.outcome}
                                    </span>
                                    <span className="font-mono text-xl font-bold">${s.amount.toLocaleString()}</span>
                                </div>
                            </div>
                        ))}
                    </div>
                </section>

                {/* 2. ALL SCANNED MARKETS */}
                <section>
                    <div className="flex flex-col md:flex-row justify-between items-end mb-6 gap-4">
                        <h2 className="text-4xl font-black bg-white border-2 border-black inline-block px-4 py-2">
                            ALL SCANNED DEALS
                        </h2>
                        <div className="flex gap-2">
                            <button onClick={() => setFilter("all")} className={`px-4 py-2 font-mono text-sm font-bold border-2 border-black ${filter === "all" ? "bg-black text-white" : "bg-white hover:bg-gray-100"}`}>ALL</button>
                            <button onClick={() => setFilter("high-vol")} className={`px-4 py-2 font-mono text-sm font-bold border-2 border-black ${filter === "high-vol" ? "bg-black text-white" : "bg-white hover:bg-gray-100"}`}>HIGH VOL</button>
                            <button onClick={() => setFilter("high-prob")} className={`px-4 py-2 font-mono text-sm font-bold border-2 border-black ${filter === "high-prob" ? "bg-black text-white" : "bg-white hover:bg-gray-100"}`}>HIGH PROB</button>
                        </div>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4 gap-6">
                        {filteredMarkets.length > 0 ? filteredMarkets.map(m => (
                            <MarketCard
                                key={m.conditionId}
                                market={m}
                                onResearch={researchMarket}
                                onInvest={investMarket}
                                researchingId={researchingId}
                            />
                        )) : (
                            <div className="col-span-full py-20 text-center font-mono text-gray-400 border-2 border-dashed border-gray-300">
                                NO MARKETS FOUND MATCHING FILTER
                            </div>
                        )}
                    </div>
                </section>

            </div>
        </div>
    );
}
