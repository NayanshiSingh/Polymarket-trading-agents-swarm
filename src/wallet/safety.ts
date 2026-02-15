import { MarketRecord, DemoPosition, WalletState } from "../types";

export interface SafetyConfig {
    MAX_ORDER_SIZE_USD: number;
    MAX_TOTAL_EXPOSURE_USD: number;
    MAX_POSITION_SIZE_PER_MARKET: number;
    MIN_LIQUIDITY_REQUIRED: number;
    MAX_SPREAD_TOLERANCE: number;
}

export interface ValidationResult {
    valid: boolean;
    reason?: string;
}

export interface SafetyMarketData {
    conditionId: string;
    liquidityNum: number;
}

export class SafetyModule {
    constructor(private config: SafetyConfig) { }

    public validateOrder(
        market: SafetyMarketData,
        side: "BUY" | "SELL",
        size: number, // in USD
        price: number,
        walletState: WalletState
    ): ValidationResult {
        // 1. Validate Order Size
        if (size > this.config.MAX_ORDER_SIZE_USD) {
            return {
                valid: false,
                reason: `Order size $${size} exceeds max $${this.config.MAX_ORDER_SIZE_USD}`,
            };
        }

        // 2. Validate Liquidity
        // Assuming market.liquidity is available, if not we skip (or fetch it)
        // MarketRecord has liquidityNum
        if (market.liquidityNum < this.config.MIN_LIQUIDITY_REQUIRED) {
            return {
                valid: false,
                reason: `Market liquidity $${market.liquidityNum} below min $${this.config.MIN_LIQUIDITY_REQUIRED}`,
            };
        }

        // 3. Validate Spread (if we have price info)
        // We need current Bid/Ask. MarketRecord might not have fresh data.
        // We will assume the caller provides fresh price if possible, or we check against market.outcomePrices
        // For now, skipping spread check here as it requires real-time CLOB data which might be stale in MarketRecord.

        // 4. Validate Exposure
        const currentExposure = this.calculateTotalExposure(walletState.positions);
        const orderExposure = size; // Simplified

        // Buying increases exposure, Selling decreases (usually)
        // If buying, check total limit
        if (side === "BUY") {
            if (currentExposure + orderExposure > this.config.MAX_TOTAL_EXPOSURE_USD) {
                return {
                    valid: false,
                    reason: `Total exposure $${currentExposure + orderExposure} exceeds max $${this.config.MAX_TOTAL_EXPOSURE_USD}`,
                };
            }

            // Check per-market exposure
            const marketExposure = this.calculateMarketExposure(walletState.positions, market.conditionId);
            if (marketExposure + orderExposure > this.config.MAX_POSITION_SIZE_PER_MARKET) {
                return {
                    valid: false,
                    reason: `Market exposure $${marketExposure + orderExposure} exceeds max $${this.config.MAX_POSITION_SIZE_PER_MARKET}`
                };
            }
        }

        return { valid: true };
    }

    private calculateTotalExposure(positions: DemoPosition[]): number {
        return positions.reduce((sum, pos) => sum + (pos.amount), 0);
    }

    private calculateMarketExposure(positions: DemoPosition[], conditionId: string): number {
        return positions
            .filter(p => p.marketId === conditionId || p.conditionId === conditionId)
            .reduce((sum, pos) => sum + (pos.amount), 0);
    }
}
