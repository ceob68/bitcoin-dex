import {
    Address,
    Blockchain,
    BytesWriter,
    Calldata,
    NetEvent,
    OP_NET,
    Revert,
} from '@btc-vision/btc-runtime/runtime';
import { StoredMapU256 } from '@btc-vision/btc-runtime/runtime/storage/maps/StoredMapU256';
import { u256 } from '@btc-vision/as-bignum/assembly';

// ─── CONSTANTS ───────────────────────────────────────────────────
const PRECISION:          u64 = 1_000_000; // 6 decimals
const MAX_LEVERAGE:       u64 = 50;
const MIN_LEVERAGE:       u64 = 2;
const FUNDING_INTERVAL:  u64 = 144;        // blocks (~1 day)
const LIQ_THRESHOLD:     u64 = 50_000;     // 5% of position (6dec)
const PROTOCOL_FEE_BPS:  u64 = 10;         // 0.1%
const OPEN_FEE_BPS:      u64 = 10;         // 0.1% open fee
const BPS_BASE:          u64 = 10_000;
const MIN_MARGIN:        u64 = 1_000;      // min 0.001 BTC (in sats equiv)

// ─── STORAGE POINTERS ────────────────────────────────────────────
const pNextPositionId:   u16 = Blockchain.nextPointer;
const pPositionMargin:   u16 = Blockchain.nextPointer;
const pPositionSize:     u16 = Blockchain.nextPointer;
const pPositionEntry:    u16 = Blockchain.nextPointer;
const pPositionLeverage: u16 = Blockchain.nextPointer;
const pPositionIsLong:   u16 = Blockchain.nextPointer;
const pPositionOwner:    u16 = Blockchain.nextPointer;
const pPositionOpen:     u16 = Blockchain.nextPointer;
const pPositionFunding:  u16 = Blockchain.nextPointer;
const pTotalLongSize:    u16 = Blockchain.nextPointer;
const pTotalShortSize:   u16 = Blockchain.nextPointer;
const pVirtualPrice:     u16 = Blockchain.nextPointer;
const pFundingRate:      u16 = Blockchain.nextPointer;
const pLastFundingBlock: u16 = Blockchain.nextPointer;
const pTotalFees:        u16 = Blockchain.nextPointer;
const pTotalVolume:      u16 = Blockchain.nextPointer;
const pTotalPositions:   u16 = Blockchain.nextPointer;
const pLPPool:           u16 = Blockchain.nextPointer;
const pLPShares:         u16 = Blockchain.nextPointer;
const pOwner:            u16 = Blockchain.nextPointer;
const pPaused:           u16 = Blockchain.nextPointer;
const pTreasuryFees:     u16 = Blockchain.nextPointer;

// ─── EVENTS ──────────────────────────────────────────────────────
class PositionOpenedEvent extends NetEvent {
    constructor(posId: u256, trader: Address, isLong: bool, margin: u256, leverage: u256, entryPrice: u256) {
        const w = new BytesWriter(32 + 32 + 1 + 32 + 32 + 32);
        w.writeU256(posId);
        w.writeAddress(trader);
        w.writeBoolean(isLong);
        w.writeU256(margin);
        w.writeU256(leverage);
        w.writeU256(entryPrice);
        super('PositionOpened', w);
    }
}

class PositionClosedEvent extends NetEvent {
    constructor(posId: u256, trader: Address, pnl: u256, isProfit: bool) {
        const w = new BytesWriter(32 + 32 + 32 + 1);
        w.writeU256(posId);
        w.writeAddress(trader);
        w.writeU256(pnl);
        w.writeBoolean(isProfit);
        super('PositionClosed', w);
    }
}

class PositionLiquidatedEvent extends NetEvent {
    constructor(posId: u256, trader: Address, liquidator: Address) {
        const w = new BytesWriter(32 + 32 + 32);
        w.writeU256(posId);
        w.writeAddress(trader);
        w.writeAddress(liquidator);
        super('PositionLiquidated', w);
    }
}

class FundingPaidEvent extends NetEvent {
    constructor(fundingRate: u256, block: u256) {
        const w = new BytesWriter(32 + 32);
        w.writeU256(fundingRate);
        w.writeU256(block);
        super('FundingPaid', w);
    }
}

class LiquidityAddedEvent extends NetEvent {
    constructor(provider: Address, amount: u256) {
        const w = new BytesWriter(32 + 32);
        w.writeAddress(provider);
        w.writeU256(amount);
        super('LiquidityAdded', w);
    }
}

// ─── HELPERS ─────────────────────────────────────────────────────
function u256ToAddr(val: u256): Address {
    const bytes = val.toBytes();
    const addr = new Uint8Array(32);
    for (let i = 0; i < 32; i++) addr[i] = bytes[i];
    return changetype<Address>(addr);
}

function addrToU256(addr: Address): u256 {
    return u256.fromBytes(changetype<Uint8Array>(addr), true);
}

@final
export class PerpForge extends OP_NET {

    // Storage maps
    private posMargin:   StoredMapU256 = new StoredMapU256(pPositionMargin);
    private posSize:     StoredMapU256 = new StoredMapU256(pPositionSize);
    private posEntry:    StoredMapU256 = new StoredMapU256(pPositionEntry);
    private posLeverage: StoredMapU256 = new StoredMapU256(pPositionLeverage);
    private posIsLong:   StoredMapU256 = new StoredMapU256(pPositionIsLong);
    private posOwner:    StoredMapU256 = new StoredMapU256(pPositionOwner);
    private posOpen:     StoredMapU256 = new StoredMapU256(pPositionOpen);
    private posFunding:  StoredMapU256 = new StoredMapU256(pPositionFunding);
    private totalLong:   StoredMapU256 = new StoredMapU256(pTotalLongSize);
    private totalShort:  StoredMapU256 = new StoredMapU256(pTotalShortSize);
    private virtPrice:   StoredMapU256 = new StoredMapU256(pVirtualPrice);
    private fundRate:    StoredMapU256 = new StoredMapU256(pFundingRate);
    private lastFunding: StoredMapU256 = new StoredMapU256(pLastFundingBlock);
    private totalFees:   StoredMapU256 = new StoredMapU256(pTotalFees);
    private totalVol:    StoredMapU256 = new StoredMapU256(pTotalVolume);
    private totalPos:    StoredMapU256 = new StoredMapU256(pTotalPositions);
    private lpPool:      StoredMapU256 = new StoredMapU256(pLPPool);
    private lpShares:    StoredMapU256 = new StoredMapU256(pLPShares);
    private nextPosId:   StoredMapU256 = new StoredMapU256(pNextPositionId);
    private ownerStore:  StoredMapU256 = new StoredMapU256(pOwner);
    private pausedStore: StoredMapU256 = new StoredMapU256(pPaused);
    private treasury:    StoredMapU256 = new StoredMapU256(pTreasuryFees);

    private readonly KEY: u256 = u256.fromU32(1);

    public constructor() { super(); }

    public override onDeployment(_calldata: Calldata): void {
        const owner = addrToU256(Blockchain.tx.sender);
        this.ownerStore.set(this.KEY, owner);
        this.nextPosId.set(this.KEY, u256.fromU32(1));
        this.virtPrice.set(this.KEY, u256.fromU64(50_000 * PRECISION)); // init $50k BTC
        this.lastFunding.set(this.KEY, u256.fromU64(Blockchain.block.number));
        this.pausedStore.set(this.KEY, u256.Zero);
    }

    public override execute(method: u32, calldata: Calldata): BytesWriter {
        switch (method) {
            case 0x50455031: return this.openPosition(calldata);    // PEP1
            case 0x50455032: return this.closePosition(calldata);   // PEP2
            case 0x50455033: return this.liquidate(calldata);       // PEP3
            case 0x50455034: return this.addLiquidity(calldata);    // PEP4
            case 0x50455035: return this.removeLiquidity(calldata); // PEP5
            case 0x50455036: return this.updatePrice(calldata);     // PEP6
            case 0x50455037: return this.applyFunding();            // PEP7
            case 0x50455038: return this.getPosition(calldata);     // PEP8
            case 0x50455039: return this.getStats();                // PEP9
            case 0x50455040: return this.getLPInfo(calldata);       // PEP0
            case 0x50455041: return this.withdrawTreasury();        // PEPA
            default: throw new Revert('Unknown method');
        }
    }

    // ── OPEN POSITION ────────────────────────────────────────────
    private openPosition(calldata: Calldata): BytesWriter {
        this.requireNotPaused();
        const margin:   u256 = calldata.readU256();
        const leverage: u256 = calldata.readU256();
        const isLong:   u256 = calldata.readU256(); // 1=long, 0=short

        const marginU64   = margin.toU64();
        const leverageU64 = leverage.toU64();

        if (marginU64 < MIN_MARGIN) throw new Revert('Margin too small');
        if (leverageU64 < MIN_LEVERAGE || leverageU64 > MAX_LEVERAGE) throw new Revert('Invalid leverage');

        const pool = (this.lpPool.get(this.KEY) || u256.Zero).toU64();
        const posSize = marginU64 * leverageU64;
        if (posSize > pool / 10) throw new Revert('Insufficient pool liquidity');

        // Apply funding before opening
        this._applyFunding();

        // Calculate open fee
        const openFee = posSize * OPEN_FEE_BPS / BPS_BASE;
        const protocolCut = openFee * PROTOCOL_FEE_BPS / BPS_BASE;
        const lpCut = openFee - protocolCut;

        // Update pool
        const newPool = pool + lpCut;
        this.lpPool.set(this.KEY, u256.fromU64(newPool));

        // Update treasury
        const tFees = (this.treasury.get(this.KEY) || u256.Zero).toU64();
        this.treasury.set(this.KEY, u256.fromU64(tFees + protocolCut));

        // Get current price
        const entryPrice = this.virtPrice.get(this.KEY) || u256.fromU64(50_000 * PRECISION);

        // Update virtual price (vAMM impact)
        this._updateVAMM(posSize, isLong.toU64() == 1, true);

        // Update OI
        if (isLong.toU64() == 1) {
            const tl = (this.totalLong.get(this.KEY) || u256.Zero).toU64();
            this.totalLong.set(this.KEY, u256.fromU64(tl + posSize));
        } else {
            const ts = (this.totalShort.get(this.KEY) || u256.Zero).toU64();
            this.totalShort.set(this.KEY, u256.fromU64(ts + posSize));
        }

        // Mint position ID
        const posId = this.nextPosId.get(this.KEY) || u256.fromU32(1);
        this.nextPosId.set(this.KEY, u256.add(posId, u256.fromU32(1)));

        // Store position
        this.posMargin.set(posId, margin);
        this.posSize.set(posId, u256.fromU64(posSize));
        this.posEntry.set(posId, entryPrice);
        this.posLeverage.set(posId, leverage);
        this.posIsLong.set(posId, isLong);
        this.posOwner.set(posId, addrToU256(Blockchain.tx.sender));
        this.posOpen.set(posId, u256.fromU32(1));
        this.posFunding.set(posId, this.fundRate.get(this.KEY) || u256.Zero);

        // Stats
        const tp = (this.totalPos.get(this.KEY) || u256.Zero).toU64();
        this.totalPos.set(this.KEY, u256.fromU64(tp + 1));
        const tv = (this.totalVol.get(this.KEY) || u256.Zero).toU64();
        this.totalVol.set(this.KEY, u256.fromU64(tv + posSize));
        const tf = (this.totalFees.get(this.KEY) || u256.Zero).toU64();
        this.totalFees.set(this.KEY, u256.fromU64(tf + openFee));

        this.emitEvent(new PositionOpenedEvent(posId, Blockchain.tx.sender, isLong.toU64() == 1, margin, leverage, entryPrice));

        const w = new BytesWriter(64);
        w.writeU256(posId);
        w.writeU256(entryPrice);
        return w;
    }

    // ── CLOSE POSITION ───────────────────────────────────────────
    private closePosition(calldata: Calldata): BytesWriter {
        const posId: u256 = calldata.readU256();

        const isOpen = (this.posOpen.get(posId) || u256.Zero).toU64();
        if (isOpen == 0) throw new Revert('Position not open');

        const ownerVal = this.posOwner.get(posId) || u256.Zero;
        const callerVal = addrToU256(Blockchain.tx.sender);
        if (!u256.eq(ownerVal, callerVal)) throw new Revert('Not position owner');

        this._applyFunding();

        const margin     = (this.posMargin.get(posId) || u256.Zero).toU64();
        const posSize    = (this.posSize.get(posId) || u256.Zero).toU64();
        const entryPrice = (this.posEntry.get(posId) || u256.Zero).toU64();
        const isLong     = (this.posIsLong.get(posId) || u256.Zero).toU64() == 1;
        const currentPrice = (this.virtPrice.get(this.KEY) || u256.Zero).toU64();

        // PnL calculation
        let pnl: u64 = 0;
        let isProfit: bool = false;
        if (isLong) {
            if (currentPrice > entryPrice) {
                pnl = (currentPrice - entryPrice) * posSize / entryPrice;
                isProfit = true;
            } else {
                pnl = (entryPrice - currentPrice) * posSize / entryPrice;
            }
        } else {
            if (currentPrice < entryPrice) {
                pnl = (entryPrice - currentPrice) * posSize / entryPrice;
                isProfit = true;
            } else {
                pnl = (currentPrice - entryPrice) * posSize / entryPrice;
            }
        }

        // Close fee
        const closeFee = posSize * OPEN_FEE_BPS / BPS_BASE;
        const protocolCut = closeFee * PROTOCOL_FEE_BPS / BPS_BASE;
        const lpCut = closeFee - protocolCut;

        // Update pool with close fee + losses
        const pool = (this.lpPool.get(this.KEY) || u256.Zero).toU64();
        if (isProfit) {
            const payout = pnl > pool ? pool : pnl;
            this.lpPool.set(this.KEY, u256.fromU64(pool - payout + lpCut));
        } else {
            this.lpPool.set(this.KEY, u256.fromU64(pool + pnl + lpCut));
        }

        // Update treasury
        const tFees = (this.treasury.get(this.KEY) || u256.Zero).toU64();
        this.treasury.set(this.KEY, u256.fromU64(tFees + protocolCut));

        // Update OI
        this._updateVAMM(posSize, isLong, false);
        if (isLong) {
            const tl = (this.totalLong.get(this.KEY) || u256.Zero).toU64();
            const newTL = tl > posSize ? tl - posSize : 0;
            this.totalLong.set(this.KEY, u256.fromU64(newTL));
        } else {
            const ts = (this.totalShort.get(this.KEY) || u256.Zero).toU64();
            const newTS = ts > posSize ? ts - posSize : 0;
            this.totalShort.set(this.KEY, u256.fromU64(newTS));
        }

        // Close position
        this.posOpen.set(posId, u256.Zero);

        const tf = (this.totalFees.get(this.KEY) || u256.Zero).toU64();
        this.totalFees.set(this.KEY, u256.fromU64(tf + closeFee));

        this.emitEvent(new PositionClosedEvent(posId, Blockchain.tx.sender, u256.fromU64(pnl), isProfit));

        const w = new BytesWriter(64);
        w.writeU256(u256.fromU64(pnl));
        w.writeU256(isProfit ? u256.fromU32(1) : u256.Zero);
        return w;
    }

    // ── LIQUIDATE ────────────────────────────────────────────────
    private liquidate(calldata: Calldata): BytesWriter {
        const posId: u256 = calldata.readU256();

        const isOpen = (this.posOpen.get(posId) || u256.Zero).toU64();
        if (isOpen == 0) throw new Revert('Position not open');

        this._applyFunding();

        const margin     = (this.posMargin.get(posId) || u256.Zero).toU64();
        const posSize    = (this.posSize.get(posId) || u256.Zero).toU64();
        const entryPrice = (this.posEntry.get(posId) || u256.Zero).toU64();
        const isLong     = (this.posIsLong.get(posId) || u256.Zero).toU64() == 1;
        const currentPrice = (this.virtPrice.get(this.KEY) || u256.Zero).toU64();

        // Check if liquidatable
        let loss: u64 = 0;
        if (isLong && currentPrice < entryPrice) {
            loss = (entryPrice - currentPrice) * posSize / entryPrice;
        } else if (!isLong && currentPrice > entryPrice) {
            loss = (currentPrice - entryPrice) * posSize / entryPrice;
        } else {
            throw new Revert('Position not liquidatable');
        }

        const marginRatio = (margin - loss) * PRECISION / margin;
        if (marginRatio > LIQ_THRESHOLD) throw new Revert('Position healthy');

        // Liquidation reward to liquidator (10% of remaining margin)
        const liquidatorReward = margin * 10_000 / BPS_BASE / 10;
        const pool = (this.lpPool.get(this.KEY) || u256.Zero).toU64();
        this.lpPool.set(this.KEY, u256.fromU64(pool + margin - liquidatorReward));

        const ownerAddr = u256ToAddr(this.posOwner.get(posId) || u256.Zero);
        this.posOpen.set(posId, u256.Zero);

        if (isLong) {
            const tl = (this.totalLong.get(this.KEY) || u256.Zero).toU64();
            this.totalLong.set(this.KEY, u256.fromU64(tl > posSize ? tl - posSize : 0));
        } else {
            const ts = (this.totalShort.get(this.KEY) || u256.Zero).toU64();
            this.totalShort.set(this.KEY, u256.fromU64(ts > posSize ? ts - posSize : 0));
        }

        this._updateVAMM(posSize, isLong, false);
        this.emitEvent(new PositionLiquidatedEvent(posId, ownerAddr, Blockchain.tx.sender));

        const w = new BytesWriter(32);
        w.writeU256(u256.fromU64(liquidatorReward));
        return w;
    }

    // ── ADD LIQUIDITY ────────────────────────────────────────────
    private addLiquidity(calldata: Calldata): BytesWriter {
        const amount: u256 = calldata.readU256();
        if (u256.eq(amount, u256.Zero)) throw new Revert('Amount must be > 0');

        const pool = (this.lpPool.get(this.KEY) || u256.Zero).toU64();
        const totalShares = (this.lpShares.get(this.KEY) || u256.Zero).toU64();
        const amountU64 = amount.toU64();

        const shares: u64 = totalShares == 0 ? amountU64 : amountU64 * totalShares / pool;

        this.lpPool.set(this.KEY, u256.fromU64(pool + amountU64));
        this.lpShares.set(this.KEY, u256.fromU64(totalShares + shares));

        const callerKey = addrToU256(Blockchain.tx.sender);
        const myShares = (this.lpShares.get(callerKey) || u256.Zero).toU64();
        this.lpShares.set(callerKey, u256.fromU64(myShares + shares));

        this.emitEvent(new LiquidityAddedEvent(Blockchain.tx.sender, amount));

        const w = new BytesWriter(32);
        w.writeU256(u256.fromU64(shares));
        return w;
    }

    // ── REMOVE LIQUIDITY ─────────────────────────────────────────
    private removeLiquidity(calldata: Calldata): BytesWriter {
        const shares: u256 = calldata.readU256();
        const callerKey = addrToU256(Blockchain.tx.sender);
        const myShares = (this.lpShares.get(callerKey) || u256.Zero).toU64();
        const sharesU64 = shares.toU64();
        if (sharesU64 > myShares) throw new Revert('Insufficient shares');

        const pool = (this.lpPool.get(this.KEY) || u256.Zero).toU64();
        const totalShares = (this.lpShares.get(this.KEY) || u256.Zero).toU64();
        const payout = sharesU64 * pool / totalShares;

        this.lpPool.set(this.KEY, u256.fromU64(pool - payout));
        this.lpShares.set(this.KEY, u256.fromU64(totalShares - sharesU64));
        this.lpShares.set(callerKey, u256.fromU64(myShares - sharesU64));

        const w = new BytesWriter(32);
        w.writeU256(u256.fromU64(payout));
        return w;
    }

    // ── UPDATE PRICE (oracle) ────────────────────────────────────
    private updatePrice(calldata: Calldata): BytesWriter {
        this.requireOwner();
        const price: u256 = calldata.readU256();
        if (u256.eq(price, u256.Zero)) throw new Revert('Invalid price');
        this.virtPrice.set(this.KEY, price);
        const w = new BytesWriter(32);
        w.writeU256(price);
        return w;
    }

    // ── APPLY FUNDING ────────────────────────────────────────────
    private applyFunding(): BytesWriter {
        this._applyFunding();
        const w = new BytesWriter(32);
        w.writeU256(this.fundRate.get(this.KEY) || u256.Zero);
        return w;
    }

    private _applyFunding(): void {
        const lastBlock = (this.lastFunding.get(this.KEY) || u256.Zero).toU64();
        const currentBlock = Blockchain.block.number;
        if (currentBlock - lastBlock < FUNDING_INTERVAL) return;

        const longOI  = (this.totalLong.get(this.KEY) || u256.Zero).toU64();
        const shortOI = (this.totalShort.get(this.KEY) || u256.Zero).toU64();

        // Funding rate = (longOI - shortOI) / totalOI * 0.01% per interval
        let rate: u64 = 0;
        if (longOI + shortOI > 0) {
            if (longOI > shortOI) {
                rate = (longOI - shortOI) * 100 / (longOI + shortOI);
            } else {
                rate = (shortOI - longOI) * 100 / (longOI + shortOI);
            }
        }

        this.fundRate.set(this.KEY, u256.fromU64(rate));
        this.lastFunding.set(this.KEY, u256.fromU64(currentBlock));

        this.emitEvent(new FundingPaidEvent(u256.fromU64(rate), u256.fromU64(currentBlock)));
    }

    // ── vAMM PRICE IMPACT ────────────────────────────────────────
    private _updateVAMM(size: u64, isLong: bool, isOpen: bool): void {
        const price = (this.virtPrice.get(this.KEY) || u256.Zero).toU64();
        const pool = (this.lpPool.get(this.KEY) || u256.Zero).toU64();
        if (pool == 0) return;

        // Price impact = size / pool * 0.1%
        const impact = size * 10 / pool;
        if (isOpen) {
            if (isLong) {
                this.virtPrice.set(this.KEY, u256.fromU64(price + impact));
            } else {
                const newPrice = price > impact ? price - impact : price;
                this.virtPrice.set(this.KEY, u256.fromU64(newPrice));
            }
        } else {
            if (isLong) {
                const newPrice = price > impact ? price - impact : price;
                this.virtPrice.set(this.KEY, u256.fromU64(newPrice));
            } else {
                this.virtPrice.set(this.KEY, u256.fromU64(price + impact));
            }
        }
    }

    // ── GET POSITION ─────────────────────────────────────────────
    private getPosition(calldata: Calldata): BytesWriter {
        const posId: u256 = calldata.readU256();
        const w = new BytesWriter(7 * 32);
        w.writeU256(this.posMargin.get(posId)   || u256.Zero);
        w.writeU256(this.posSize.get(posId)     || u256.Zero);
        w.writeU256(this.posEntry.get(posId)    || u256.Zero);
        w.writeU256(this.posLeverage.get(posId) || u256.Zero);
        w.writeU256(this.posIsLong.get(posId)   || u256.Zero);
        w.writeU256(this.posOpen.get(posId)     || u256.Zero);
        w.writeU256(this.posOwner.get(posId)    || u256.Zero);
        return w;
    }

    // ── GET STATS ────────────────────────────────────────────────
    private getStats(): BytesWriter {
        const w = new BytesWriter(8 * 32);
        w.writeU256(this.virtPrice.get(this.KEY)  || u256.Zero);
        w.writeU256(this.totalLong.get(this.KEY)  || u256.Zero);
        w.writeU256(this.totalShort.get(this.KEY) || u256.Zero);
        w.writeU256(this.lpPool.get(this.KEY)     || u256.Zero);
        w.writeU256(this.totalFees.get(this.KEY)  || u256.Zero);
        w.writeU256(this.totalVol.get(this.KEY)   || u256.Zero);
        w.writeU256(this.totalPos.get(this.KEY)   || u256.Zero);
        w.writeU256(this.fundRate.get(this.KEY)   || u256.Zero);
        return w;
    }

    // ── GET LP INFO ──────────────────────────────────────────────
    private getLPInfo(calldata: Calldata): BytesWriter {
        const addrVal: u256 = calldata.readU256();
        const myShares   = this.lpShares.get(addrVal)  || u256.Zero;
        const totalShares = this.lpShares.get(this.KEY) || u256.Zero;
        const pool        = this.lpPool.get(this.KEY)   || u256.Zero;
        const w = new BytesWriter(3 * 32);
        w.writeU256(myShares);
        w.writeU256(totalShares);
        w.writeU256(pool);
        return w;
    }

    // ── WITHDRAW TREASURY ────────────────────────────────────────
    private withdrawTreasury(): BytesWriter {
        this.requireOwner();
        const fees = this.treasury.get(this.KEY) || u256.Zero;
        this.treasury.set(this.KEY, u256.Zero);
        const w = new BytesWriter(32);
        w.writeU256(fees);
        return w;
    }

    // ── GUARDS ───────────────────────────────────────────────────
    private requireOwner(): void {
        const owner = this.ownerStore.get(this.KEY) || u256.Zero;
        const caller = addrToU256(Blockchain.tx.sender);
        if (!u256.eq(owner, caller)) throw new Revert('Not owner');
    }

    private requireNotPaused(): void {
        const paused = (this.pausedStore.get(this.KEY) || u256.Zero).toU64();
        if (paused == 1) throw new Revert('Contract paused');
    }
}
