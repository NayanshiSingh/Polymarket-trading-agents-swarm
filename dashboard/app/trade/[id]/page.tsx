"use client";

import { useEffect, useState } from "react";
import { useParams } from "next/navigation";
import Link from "next/link";

interface PriceSnapshot {
    timestamp: string;
    price: number;
    pnl: number;
    pnlPercent: number;
}

interface Trade {
    id: string;
    question: string;
    outcome: string;
    entryPrice: number;
    currentPrice: number;
    amount: number;
    shares: number;
    openedAt: string;
    closedAt: string | null;
    status: string;
    pnl: number;
    pnlPercent: number;
    llmScore: number | null;
    llmReasoning: string | null;
    dealScore: number | null;
    confidence: string | null;
}

export default function TradeDetailPage() {
    const params = useParams();
    const id = params.id as string;
    const [trade, setTrade] = useState<Trade | null>(null);
    const [history, setHistory] = useState<PriceSnapshot[]>([]);
    const [loading, setLoading] = useState(true);

    useEffect(() => {
        async function fetchTrade() {
            try {
                const res = await fetch(`/api/trades/${id}`);
                const data = await res.json();
                setTrade(data.trade);
                setHistory(data.history || []);
            } catch (err) {
                console.error("Failed to fetch trade:", err);
            } finally {
                setLoading(false);
            }
        }
        fetchTrade();
    }, [id]);

    if (loading) {
        return (
            <div className="loading-container">
                <div className="loading-spinner" />
                <div className="loading-text">Loading trade...</div>
            </div>
        );
    }

    if (!trade) {
        return (
            <div className="app-container">
                <Link href="/" className="back-link">← Back to dashboard</Link>
                <div className="empty-state">
                    <div className="empty-icon">❌</div>
                    <p>Trade not found</p>
                </div>
            </div>
        );
    }

    const pnlPositive = trade.pnl >= 0;
    const priceChange = trade.currentPrice - trade.entryPrice;
    const priceChangePercent = (priceChange / trade.entryPrice) * 100;
    const currentValue = trade.shares * trade.currentPrice;

    // Prepare chart data
    const chartPrices = history.length >= 2
        ? history
        : trade.entryPrice !== trade.currentPrice
            ? [
                { timestamp: trade.openedAt, price: trade.entryPrice, pnl: 0, pnlPercent: 0 },
                { timestamp: new Date().toISOString(), price: trade.currentPrice, pnl: trade.pnl, pnlPercent: trade.pnlPercent },
            ]
            : [{ timestamp: trade.openedAt, price: trade.entryPrice, pnl: 0, pnlPercent: 0 }];

    return (
        <div className="app-container">
            <Link href="/" className="back-link">← Back to dashboard</Link>

            {/* Header */}
            <div className="trade-detail-header">
                <div className="trade-detail-question">{trade.question}</div>
                <div className="trade-detail-meta">
                    <span className={`trade-outcome ${trade.outcome.toLowerCase()}`}>
                        {trade.outcome}
                    </span>
                    <span className={`status-pill ${trade.status}`}>
                        {trade.status}
                    </span>
                    {trade.confidence && (
                        <span style={{ fontSize: "0.75rem", color: "var(--text-muted)" }}>
                            {trade.confidence} confidence
                        </span>
                    )}
                </div>
            </div>

            {/* Stats */}
            <div className="detail-stats-grid">
                <div className="stat-card animate-in">
                    <div className="stat-label">Current Value</div>
                    <div className="stat-value">${currentValue.toFixed(2)}</div>
                    <div className="stat-change" style={{ color: "var(--text-muted)" }}>
                        of ${trade.amount.toFixed(2)} invested
                    </div>
                </div>

                <div className="stat-card animate-in">
                    <div className="stat-label">P&L</div>
                    <div className={`stat-value ${pnlPositive ? "positive" : "negative"}`}>
                        {pnlPositive ? "+" : ""}${trade.pnl.toFixed(2)}
                    </div>
                    <div className={`stat-change ${pnlPositive ? "positive" : "negative"}`}>
                        {pnlPositive ? "+" : ""}{trade.pnlPercent.toFixed(1)}%
                    </div>
                </div>

                <div className="stat-card animate-in">
                    <div className="stat-label">Price</div>
                    <div className="stat-value">
                        {(trade.currentPrice * 100).toFixed(1)}¢
                    </div>
                    <div className={`stat-change ${priceChange >= 0 ? "positive" : "negative"}`}>
                        {priceChange >= 0 ? "▲" : "▼"} {Math.abs(priceChange * 100).toFixed(1)}¢
                        ({priceChangePercent >= 0 ? "+" : ""}{priceChangePercent.toFixed(1)}%)
                    </div>
                </div>

                <div className="stat-card animate-in">
                    <div className="stat-label">Entry Price</div>
                    <div className="stat-value">{(trade.entryPrice * 100).toFixed(1)}¢</div>
                    <div className="stat-change" style={{ color: "var(--text-muted)" }}>
                        {trade.shares.toFixed(2)} shares
                    </div>
                </div>

                {trade.dealScore && (
                    <div className="stat-card animate-in">
                        <div className="stat-label">Deal Score</div>
                        <div className="stat-value" style={{
                            color: trade.dealScore >= 70 ? "var(--green)" : trade.dealScore >= 50 ? "var(--yellow)" : "var(--red)"
                        }}>
                            {trade.dealScore}/100
                        </div>
                        {trade.llmScore && (
                            <div className="stat-change" style={{ color: "var(--text-muted)" }}>
                                LLM: {trade.llmScore}/10
                            </div>
                        )}
                    </div>
                )}

                <div className="stat-card animate-in">
                    <div className="stat-label">Opened</div>
                    <div className="stat-value" style={{ fontSize: "0.85rem" }}>
                        {new Date(trade.openedAt).toLocaleString()}
                    </div>
                    <div className="stat-change" style={{ color: "var(--text-muted)" }}>
                        {history.length} price snapshots
                    </div>
                </div>
            </div>

            {/* Price Chart */}
            <div className="chart-container animate-in">
                <div className="section-title" style={{ marginBottom: "1rem" }}>
                    📈 Price History
                </div>
                <PriceChart data={chartPrices} entryPrice={trade.entryPrice} />
            </div>

            {/* LLM Reasoning */}
            {trade.llmReasoning && (
                <div className="section animate-in">
                    <div className="section-title" style={{ marginBottom: "0.75rem" }}>
                        🤖 AI Analysis
                    </div>
                    <div className="reasoning-card">
                        <div className="reasoning-text">&ldquo;{trade.llmReasoning}&rdquo;</div>
                    </div>
                </div>
            )}

            {/* Price History Table */}
            {history.length > 0 && (
                <div className="section animate-in">
                    <div className="section-title" style={{ marginBottom: "0.75rem" }}>
                        🕐 Snapshot Log
                        <span className="section-badge">{history.length}</span>
                    </div>
                    <div style={{ display: "flex", flexDirection: "column", gap: "0.25rem" }}>
                        {history.slice().reverse().map((s, i) => (
                            <div key={i} style={{
                                display: "grid",
                                gridTemplateColumns: "1fr auto auto",
                                gap: "1rem",
                                padding: "0.6rem 0.8rem",
                                background: i % 2 === 0 ? "var(--bg-card)" : "transparent",
                                borderRadius: "var(--radius-sm)",
                                fontSize: "0.8rem",
                                fontFamily: "var(--font-mono)",
                            }}>
                                <span style={{ color: "var(--text-muted)" }}>
                                    {new Date(s.timestamp).toLocaleString()}
                                </span>
                                <span>{(s.price * 100).toFixed(1)}¢</span>
                                <span style={{ color: s.pnl >= 0 ? "var(--green)" : "var(--red)" }}>
                                    {s.pnl >= 0 ? "+" : ""}${s.pnl.toFixed(2)}
                                </span>
                            </div>
                        ))}
                    </div>
                </div>
            )}
        </div>
    );
}

function PriceChart({ data, entryPrice }: { data: PriceSnapshot[]; entryPrice: number }) {
    if (data.length < 1) {
        return (
            <div className="empty-state" style={{ padding: "2rem" }}>
                <p>No price data yet. Run the watcher to collect snapshots.</p>
                <code style={{ marginTop: "0.5rem", color: "var(--text-muted)", fontSize: "0.8rem" }}>
                    npm run watch:once
                </code>
            </div>
        );
    }

    const prices = data.map((d) => d.price);
    const min = Math.min(...prices, entryPrice) * 0.98;
    const max = Math.max(...prices, entryPrice) * 1.02;
    const range = max - min || 0.01;

    const entryLinePercent = ((entryPrice - min) / range) * 100;

    return (
        <div style={{ position: "relative" }}>
            {/* Entry price line */}
            <div style={{
                position: "absolute",
                left: 0,
                right: 0,
                bottom: `${entryLinePercent}%`,
                height: "1px",
                borderBottom: "1px dashed rgba(99, 102, 241, 0.4)",
                zIndex: 2,
                pointerEvents: "none",
            }}>
                <span style={{
                    position: "absolute",
                    right: 0,
                    top: "-0.85rem",
                    fontSize: "0.6rem",
                    color: "var(--accent-light)",
                    fontFamily: "var(--font-mono)",
                    background: "var(--bg-card)",
                    padding: "0 0.3rem",
                }}>
                    Entry {(entryPrice * 100).toFixed(1)}¢
                </span>
            </div>

            <div className="chart-area">
                {data.map((d, i) => {
                    const height = ((d.price - min) / range) * 100;
                    const isUp = d.price >= entryPrice;
                    return (
                        <div
                            key={i}
                            className={`chart-bar ${isUp ? "up" : "down"}`}
                            style={{ height: `${Math.max(height, 3)}%` }}
                        >
                            <div className="tooltip">
                                {(d.price * 100).toFixed(1)}¢ | {d.pnl >= 0 ? "+" : ""}${d.pnl.toFixed(2)}
                                <br />
                                {new Date(d.timestamp).toLocaleString()}
                            </div>
                        </div>
                    );
                })}
            </div>

            <div className="chart-labels">
                <span>{data.length > 0 ? new Date(data[0].timestamp).toLocaleDateString() : ""}</span>
                <span>{(min * 100).toFixed(0)}¢ – {(max * 100).toFixed(0)}¢</span>
                <span>{data.length > 0 ? new Date(data[data.length - 1].timestamp).toLocaleDateString() : ""}</span>
            </div>
        </div>
    );
}
