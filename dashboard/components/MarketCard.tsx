import { useState, useRef, useEffect } from "react";
import { Market } from "@/types";

export const MarketCard = ({
    market,
    onResearch,
    onInvest,
    onClick,
    researchingId,
    flash
}: {
    market: Market,
    onResearch: (id: string) => void,
    onInvest: (id: string, outcome: string) => Promise<void>,
    onClick: (market: Market) => void,
    researchingId: string | null,
    flash?: "up" | "down" | null
}) => {
    const prices = JSON.parse(market.outcomePrices || "[0.5, 0.5]");
    const yesPrice = prices[0] * 100;
    const noPrice = prices[1] * 100;
    const isResearching = researchingId === market.conditionId;

    // Track previous price for flash
    const prevYes = useRef(yesPrice);
    const [localFlash, setLocalFlash] = useState<"up" | "down" | null>(null);

    useEffect(() => {
        if (Math.abs(yesPrice - prevYes.current) > 0.05) {
            setLocalFlash(yesPrice > prevYes.current ? "up" : "down");
            prevYes.current = yesPrice;
            const timer = setTimeout(() => setLocalFlash(null), 700);
            return () => clearTimeout(timer);
        }
    }, [yesPrice]);

    const effectiveFlash = flash || localFlash;

    // Investment Interaction State
    const [investStatus, setInvestStatus] = useState<"idle" | "investing" | "success" | "failed">("idle");
    const [lastOutcome, setLastOutcome] = useState<string | null>(null);

    const handleInvest = async (e: React.MouseEvent, outcome: string) => {
        e.stopPropagation();
        if (investStatus === "investing") return;
        setInvestStatus("investing");
        setLastOutcome(outcome);
        try {
            await onInvest(market.conditionId, outcome);
            setInvestStatus("success");
            setTimeout(() => {
                setInvestStatus("idle");
                setLastOutcome(null);
            }, 2000);
        } catch (e) {
            console.error(e);
            setInvestStatus("failed");
            setTimeout(() => {
                setInvestStatus("idle");
                setLastOutcome(null);
            }, 2000);
        }
    };

    const handleResearch = (e: React.MouseEvent) => {
        e.stopPropagation();
        onResearch(market.conditionId);
    };

    return (
        <div
            onClick={() => onClick(market)}
            className={`bg-white brutalist-border p-5 flex flex-col justify-between h-full relative group hover:-translate-y-1 hover:shadow-[8px_8px_0px_#000] transition-all duration-200 cursor-pointer ${effectiveFlash ? "card-updated" : ""}`}
        >
            <div>
                <div className="flex justify-between items-start mb-2">
                    <span className="bg-black text-white text-[10px] font-mono px-1 py-0.5">VOL: ${(market.volume24hr / 1000).toFixed(1)}k</span>
                    {market.researchResult && <span className="text-[10px] font-mono border border-black px-1 py-0.5 bg-[#00D166]/20 text-black">RESEARCHED</span>}
                </div>
                <h3 className="text-lg font-bold leading-tight mb-4 line-clamp-2 min-h-[3.5rem]">{market.question}</h3>

                {/* Animated Probability Bars */}
                <div className="space-y-2 mb-4 font-mono text-xs">
                    <div className="flex items-center gap-2">
                        <span className="w-8">YES</span>
                        <div className={`flex-1 h-4 bg-gray-100 border border-black relative overflow-hidden ${effectiveFlash === "up" ? "price-flash-up" : ""}`}>
                            <div className="h-full bg-[#00D166] prob-bar" style={{ width: `${yesPrice}%` }}></div>
                            <span className="absolute right-1 top-0 bottom-0 flex items-center text-[10px] mix-blend-difference text-white font-bold">
                                {yesPrice.toFixed(1)}%
                            </span>
                        </div>
                    </div>
                    <div className="flex items-center gap-2">
                        <span className="w-8">NO</span>
                        <div className={`flex-1 h-4 bg-gray-100 border border-black relative overflow-hidden ${effectiveFlash === "down" ? "price-flash-down" : ""}`}>
                            <div className="h-full bg-[#FF3333] prob-bar" style={{ width: `${noPrice}%` }}></div>
                            <span className="absolute right-1 top-0 bottom-0 flex items-center text-[10px] mix-blend-difference text-white font-bold">
                                {noPrice.toFixed(1)}%
                            </span>
                        </div>
                    </div>
                </div>
            </div>

            <div className="mt-auto space-y-3">
                {market.researchResult ? (
                    <>
                        <div className="bg-[#F0F0F0] p-2 text-[10px] border-l-2 border-black font-mono leading-tight">
                            <span className="font-bold">{market.researchResult.recommendedOutcome}</span>: {market.researchResult.reasoning.substring(0, 80)}...
                        </div>
                        {investStatus === "success" ? (
                            <div className="w-full bg-black text-[#00D166] py-2 font-bold text-sm text-center border border-black animate-pulse">
                                ✅ BET PLACED: {lastOutcome?.toUpperCase()}
                            </div>
                        ) : (
                            <div className="grid grid-cols-2 gap-2">
                                <button
                                    onClick={(e) => handleInvest(e, "Yes")}
                                    disabled={investStatus === "investing"}
                                    className="bg-black text-white hover:bg-[#00D166] py-2 font-bold text-sm transition-colors border border-black disabled:opacity-50"
                                >
                                    {investStatus === "investing" && lastOutcome === "Yes" ? "..." : "BET YES"}
                                </button>
                                <button
                                    onClick={(e) => handleInvest(e, "No")}
                                    disabled={investStatus === "investing"}
                                    className="bg-white text-black border border-black hover:bg-[#FF3333] hover:text-white py-2 font-bold text-sm transition-colors disabled:opacity-50"
                                >
                                    {investStatus === "investing" && lastOutcome === "No" ? "..." : "BET NO"}
                                </button>
                            </div>
                        )}
                        {investStatus === "failed" && (
                            <div className="w-full bg-black text-[#FF3333] py-2 font-bold text-sm text-center border border-black animate-pulse">
                                ❌ FAILED
                            </div>
                        )}
                    </>
                ) : (
                    <button
                        onClick={handleResearch}
                        disabled={!!researchingId}
                        className="w-full py-3 border-2 border-dashed border-gray-300 text-gray-400 font-mono text-xs hover:border-black hover:text-black hover:bg-gray-50 transition-all uppercase"
                    >
                        {isResearching ? "ANALYZING..." : "RUN RESEARCH AGENT 🔬"}
                    </button>
                )}
            </div>
        </div>
    );
};
