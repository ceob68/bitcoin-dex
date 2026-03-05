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

function addrToU256(addr: Address): u256 {
    return u256.fromBytes(changetype<Uint8Array>(addr), true);
}

function compositeKey(addr: Address, id: u32): u256 {
    return u256.add(addrToU256(addr), u256.fromU32(id * 999983));
}

function u256ToU64(v: u256): u64 {
    const b = v.toBytes();
    let r: u64 = 0;
    for (let i = 0; i < 8; i++) r |= (<u64>b[i]) << (<u64>(i * 8));
    return r;
}

function sqrt256(n: u256): u256 {
    if (u256.eq(n, u256.fromU32(0))) return u256.fromU32(0);
    let x = n;
    let y = u256.div(u256.add(x, u256.fromU32(1)), u256.fromU32(2));
    while (u256.lt(y, x)) {
        x = y;
        y = u256.div(u256.add(u256.div(n, x), x), u256.fromU32(2));
    }
    return x;
}

// ── STORAGE POINTERS ─────────────────────────────────────────────────────────
const pPoolCount:      u16 = Blockchain.nextPointer;
const pPoolToken0:     u16 = Blockchain.nextPointer;
const pPoolToken1:     u16 = Blockchain.nextPointer;
const pPoolReserve0:   u16 = Blockchain.nextPointer;
const pPoolReserve1:   u16 = Blockchain.nextPointer;
const pPoolLPSupply:   u16 = Blockchain.nextPointer;
const pPoolFee:        u16 = Blockchain.nextPointer;
const pPoolVolume:     u16 = Blockchain.nextPointer;
const pPoolTxCount:    u16 = Blockchain.nextPointer;
const pLPBalance:      u16 = Blockchain.nextPointer;
const pUserSwapCount:  u16 = Blockchain.nextPointer;
const pTotalVolume:    u16 = Blockchain.nextPointer;
const pTotalFees:      u16 = Blockchain.nextPointer;
const pTokenPoolMap:   u16 = Blockchain.nextPointer;
const pPoolActive:     u16 = Blockchain.nextPointer;
const pPoolCreator:    u16 = Blockchain.nextPointer;

const GLOBAL_KEY: u256 = u256.fromU32(1);
const ZERO: u256        = u256.fromU32(0);
const ONE: u256         = u256.fromU32(1);
const FEE_DENOM: u256   = u256.fromU32(10000); // basis points
const DEFAULT_FEE: u256 = u256.fromU32(30);    // 0.30%
const MIN_LIQUIDITY: u256 = u256.fromU32(1000);

// ── EVENTS ───────────────────────────────────────────────────────────────────

class PoolCreatedEvent extends NetEvent {
    constructor(poolId: u256, token0: Address, token1: Address, fee: u256) {
        const w = new BytesWriter(160);
        w.writeU256(poolId);
        w.writeAddress(token0);
        w.writeAddress(token1);
        w.writeU256(fee);
        super('PoolCreated', w);
    }
}

class LiquidityAddedEvent extends NetEvent {
    constructor(poolId: u256, provider: Address, amt0: u256, amt1: u256, lpMinted: u256) {
        const w = new BytesWriter(192);
        w.writeU256(poolId);
        w.writeAddress(provider);
        w.writeU256(amt0);
        w.writeU256(amt1);
        w.writeU256(lpMinted);
        super('LiquidityAdded', w);
    }
}

class LiquidityRemovedEvent extends NetEvent {
    constructor(poolId: u256, provider: Address, lpBurned: u256, amt0: u256, amt1: u256) {
        const w = new BytesWriter(192);
        w.writeU256(poolId);
        w.writeAddress(provider);
        w.writeU256(lpBurned);
        w.writeU256(amt0);
        w.writeU256(amt1);
        super('LiquidityRemoved', w);
    }
}

class SwapEvent extends NetEvent {
    constructor(poolId: u256, trader: Address, amtIn: u256, amtOut: u256, zeroForOne: u256) {
        const w = new BytesWriter(192);
        w.writeU256(poolId);
        w.writeAddress(trader);
        w.writeU256(amtIn);
        w.writeU256(amtOut);
        w.writeU256(zeroForOne);
        super('Swap', w);
    }
}

class FlashSwapEvent extends NetEvent {
    constructor(poolId: u256, borrower: Address, amt0: u256, amt1: u256, fee: u256) {
        const w = new BytesWriter(192);
        w.writeU256(poolId);
        w.writeAddress(borrower);
        w.writeU256(amt0);
        w.writeU256(amt1);
        w.writeU256(fee);
        super('FlashSwap', w);
    }
}

// ── CONTRACT ──────────────────────────────────────────────────────────────────

@final
export class BTCDex extends OP_NET {
    private poolCount:     StoredMapU256 = new StoredMapU256(pPoolCount);
    private poolToken0:    StoredMapU256 = new StoredMapU256(pPoolToken0);
    private poolToken1:    StoredMapU256 = new StoredMapU256(pPoolToken1);
    private poolReserve0:  StoredMapU256 = new StoredMapU256(pPoolReserve0);
    private poolReserve1:  StoredMapU256 = new StoredMapU256(pPoolReserve1);
    private poolLPSupply:  StoredMapU256 = new StoredMapU256(pPoolLPSupply);
    private poolFee:       StoredMapU256 = new StoredMapU256(pPoolFee);
    private poolVolume:    StoredMapU256 = new StoredMapU256(pPoolVolume);
    private poolTxCount:   StoredMapU256 = new StoredMapU256(pPoolTxCount);
    private lpBalance:     StoredMapU256 = new StoredMapU256(pLPBalance);
    private userSwapCount: StoredMapU256 = new StoredMapU256(pUserSwapCount);
    private totalVolume:   StoredMapU256 = new StoredMapU256(pTotalVolume);
    private totalFees:     StoredMapU256 = new StoredMapU256(pTotalFees);
    private tokenPoolMap:  StoredMapU256 = new StoredMapU256(pTokenPoolMap);
    private poolActive:    StoredMapU256 = new StoredMapU256(pPoolActive);
    private poolCreator:   StoredMapU256 = new StoredMapU256(pPoolCreator);

    constructor() { super(); }

    public override onDeployment(_calldata: Calldata): void {
        this.poolCount.set(GLOBAL_KEY, ZERO);
        this.totalVolume.set(GLOBAL_KEY, ZERO);
        this.totalFees.set(GLOBAL_KEY, ZERO);
    }

    public override execute(method: u32, calldata: Calldata): BytesWriter {
        switch (method) {
            case 0x43524C50: return this.createPool(calldata);
            case 0x41444C51: return this.addLiquidity(calldata);
            case 0x524D4C51: return this.removeLiquidity(calldata);
            case 0x53574150: return this.swap(calldata);
            case 0x53574F31: return this.swapExactOut(calldata);
            case 0x464C5348: return this.flashSwap(calldata);
            case 0x47505249: return this.getPoolInfo(calldata);
            case 0x47505254: return this.getPrice(calldata);
            case 0x47414D54: return this.getAmountOut(calldata);
            case 0x474C5042: return this.getLPBalance(calldata);
            default: throw new Revert('Unknown method');
        }
    }

    // ── CREATE POOL ───────────────────────────────────────────────────────────
    private createPool(calldata: Calldata): BytesWriter {
        const token0: Address = calldata.readAddress();
        const token1: Address = calldata.readAddress();
        const fee: u256       = calldata.readU256();
        const creator: Address = Blockchain.tx.sender;

        // fee between 1bp and 100bp
        if (u256.lt(fee, ONE) || u256.gt(fee, u256.fromU32(100)))
            throw new Revert('Fee out of range');

        const cur    = this.poolCount.get(GLOBAL_KEY);
        const poolId = u256.add(cur, ONE);
        this.poolCount.set(GLOBAL_KEY, poolId);

        this.poolToken0.set(poolId, addrToU256(token0));
        this.poolToken1.set(poolId, addrToU256(token1));
        this.poolReserve0.set(poolId, ZERO);
        this.poolReserve1.set(poolId, ZERO);
        this.poolLPSupply.set(poolId, ZERO);
        this.poolFee.set(poolId, fee);
        this.poolVolume.set(poolId, ZERO);
        this.poolTxCount.set(poolId, ZERO);
        this.poolActive.set(poolId, ONE);
        this.poolCreator.set(poolId, addrToU256(creator));

        this.emitEvent(new PoolCreatedEvent(poolId, token0, token1, fee));

        const w = new BytesWriter(32);
        w.writeU256(poolId);
        return w;
    }

    // ── ADD LIQUIDITY (x*y=k AMM) ─────────────────────────────────────────────
    private addLiquidity(calldata: Calldata): BytesWriter {
        const poolId: u256  = calldata.readU256();
        const amt0: u256    = calldata.readU256();
        const amt1: u256    = calldata.readU256();
        const provider: Address = Blockchain.tx.sender;

        this._requireActive(poolId);
        if (u256.eq(amt0, ZERO) || u256.eq(amt1, ZERO)) throw new Revert('Zero amount');

        const r0 = this.poolReserve0.get(poolId);
        const r1 = this.poolReserve1.get(poolId);
        const lp = this.poolLPSupply.get(poolId);

        let lpMinted: u256;

        if (u256.eq(lp, ZERO)) {
            // first deposit: LP = sqrt(amt0 * amt1) - MIN_LIQUIDITY
            const product = u256.mul(amt0, amt1);
            const sqrtProd = sqrt256(product);
            if (!u256.gt(sqrtProd, MIN_LIQUIDITY)) throw new Revert('Insufficient initial liquidity');
            lpMinted = u256.sub(sqrtProd, MIN_LIQUIDITY);
            // lock MIN_LIQUIDITY forever (burn address)
            this.poolLPSupply.set(poolId, MIN_LIQUIDITY);
        } else {
            // subsequent deposits: proportional
            // lp = min(amt0/r0, amt1/r1) * totalLP
            const lp0 = u256.div(u256.mul(amt0, lp), r0);
            const lp1 = u256.div(u256.mul(amt1, lp), r1);
            lpMinted = u256.lt(lp0, lp1) ? lp0 : lp1;
        }

        if (u256.eq(lpMinted, ZERO)) throw new Revert('Zero LP minted');

        // update reserves
        this.poolReserve0.set(poolId, u256.add(r0, amt0));
        this.poolReserve1.set(poolId, u256.add(r1, amt1));

        // mint LP tokens
        const newSupply = u256.add(this.poolLPSupply.get(poolId), lpMinted);
        this.poolLPSupply.set(poolId, newSupply);

        // credit LP balance to provider
        const lpKey = compositeKey(provider, u256ToU64(poolId) as u32);
        const curBal = this.lpBalance.get(lpKey);
        this.lpBalance.set(lpKey, u256.add(curBal, lpMinted));

        this.emitEvent(new LiquidityAddedEvent(poolId, provider, amt0, amt1, lpMinted));

        const w = new BytesWriter(32);
        w.writeU256(lpMinted);
        return w;
    }

    // ── REMOVE LIQUIDITY ──────────────────────────────────────────────────────
    private removeLiquidity(calldata: Calldata): BytesWriter {
        const poolId: u256   = calldata.readU256();
        const lpAmt: u256    = calldata.readU256();
        const provider: Address = Blockchain.tx.sender;

        this._requireActive(poolId);
        if (u256.eq(lpAmt, ZERO)) throw new Revert('Zero LP');

        const lpKey = compositeKey(provider, u256ToU64(poolId) as u32);
        const bal   = this.lpBalance.get(lpKey);
        if (u256.gt(lpAmt, bal)) throw new Revert('Insufficient LP balance');

        const totalLP = this.poolLPSupply.get(poolId);
        const r0      = this.poolReserve0.get(poolId);
        const r1      = this.poolReserve1.get(poolId);

        // proportional withdrawal
        const out0 = u256.div(u256.mul(lpAmt, r0), totalLP);
        const out1 = u256.div(u256.mul(lpAmt, r1), totalLP);

        if (u256.eq(out0, ZERO) && u256.eq(out1, ZERO)) throw new Revert('Zero output');

        // burn LP
        this.lpBalance.set(lpKey, u256.sub(bal, lpAmt));
        this.poolLPSupply.set(poolId, u256.sub(totalLP, lpAmt));

        // update reserves
        this.poolReserve0.set(poolId, u256.sub(r0, out0));
        this.poolReserve1.set(poolId, u256.sub(r1, out1));

        this.emitEvent(new LiquidityRemovedEvent(poolId, provider, lpAmt, out0, out1));

        const w = new BytesWriter(64);
        w.writeU256(out0);
        w.writeU256(out1);
        return w;
    }

    // ── SWAP (exact in) ───────────────────────────────────────────────────────
    private swap(calldata: Calldata): BytesWriter {
        const poolId: u256    = calldata.readU256();
        const amtIn: u256     = calldata.readU256();
        const zeroForOne: u256 = calldata.readU256(); // 1 = token0→token1
        const minOut: u256    = calldata.readU256();
        const trader: Address = Blockchain.tx.sender;

        this._requireActive(poolId);
        if (u256.eq(amtIn, ZERO)) throw new Revert('Zero input');

        const fee   = this.poolFee.get(poolId);
        const r0    = this.poolReserve0.get(poolId);
        const r1    = this.poolReserve1.get(poolId);

        if (u256.eq(r0, ZERO) || u256.eq(r1, ZERO)) throw new Revert('Empty pool');

        // amtInAfterFee = amtIn * (10000 - fee) / 10000
        const amtInFee  = u256.sub(FEE_DENOM, fee);
        const amtInNet  = u256.div(u256.mul(amtIn, amtInFee), FEE_DENOM);
        const feeAmt    = u256.sub(amtIn, amtInNet);

        let amtOut: u256;
        let newR0: u256;
        let newR1: u256;

        if (!u256.eq(zeroForOne, ZERO)) {
            // token0 → token1: amtOut = r1 * amtInNet / (r0 + amtInNet)
            amtOut = u256.div(u256.mul(r1, amtInNet), u256.add(r0, amtInNet));
            newR0  = u256.add(r0, amtIn);
            newR1  = u256.sub(r1, amtOut);
        } else {
            // token1 → token0
            amtOut = u256.div(u256.mul(r0, amtInNet), u256.add(r1, amtInNet));
            newR1  = u256.add(r1, amtIn);
            newR0  = u256.sub(r0, amtOut);
        }

        if (u256.lt(amtOut, minOut)) throw new Revert('Slippage exceeded');
        if (u256.eq(amtOut, ZERO)) throw new Revert('Zero output');

        // update reserves
        this.poolReserve0.set(poolId, newR0);
        this.poolReserve1.set(poolId, newR1);

        // update stats
        const vol = this.poolVolume.get(poolId);
        this.poolVolume.set(poolId, u256.add(vol, amtIn));
        const tx = this.poolTxCount.get(poolId);
        this.poolTxCount.set(poolId, u256.add(tx, ONE));
        const tv = this.totalVolume.get(GLOBAL_KEY);
        this.totalVolume.set(GLOBAL_KEY, u256.add(tv, amtIn));
        const tf = this.totalFees.get(GLOBAL_KEY);
        this.totalFees.set(GLOBAL_KEY, u256.add(tf, feeAmt));

        // user swap counter
        const uKey = addrToU256(trader);
        const uCnt = this.userSwapCount.get(uKey);
        this.userSwapCount.set(uKey, u256.add(uCnt, ONE));

        this.emitEvent(new SwapEvent(poolId, trader, amtIn, amtOut, zeroForOne));

        const w = new BytesWriter(64);
        w.writeU256(amtOut);
        w.writeU256(feeAmt);
        return w;
    }

    // ── SWAP EXACT OUT ────────────────────────────────────────────────────────
    private swapExactOut(calldata: Calldata): BytesWriter {
        const poolId: u256     = calldata.readU256();
        const amtOut: u256     = calldata.readU256();
        const zeroForOne: u256 = calldata.readU256();
        const maxIn: u256      = calldata.readU256();
        const trader: Address  = Blockchain.tx.sender;

        this._requireActive(poolId);
        if (u256.eq(amtOut, ZERO)) throw new Revert('Zero output');

        const fee = this.poolFee.get(poolId);
        const r0  = this.poolReserve0.get(poolId);
        const r1  = this.poolReserve1.get(poolId);

        if (u256.eq(r0, ZERO) || u256.eq(r1, ZERO)) throw new Revert('Empty pool');

        const amtInFee = u256.sub(FEE_DENOM, fee);
        let amtIn: u256;

        if (!u256.eq(zeroForOne, ZERO)) {
            if (!u256.lt(amtOut, r1)) throw new Revert('Insufficient liquidity');
            // amtIn = r0 * amtOut / ((r1 - amtOut) * (1 - fee)) + 1
            const denom = u256.div(u256.mul(u256.sub(r1, amtOut), amtInFee), FEE_DENOM);
            amtIn = u256.add(u256.div(u256.mul(r0, amtOut), denom), ONE);
        } else {
            if (!u256.lt(amtOut, r0)) throw new Revert('Insufficient liquidity');
            const denom = u256.div(u256.mul(u256.sub(r0, amtOut), amtInFee), FEE_DENOM);
            amtIn = u256.add(u256.div(u256.mul(r1, amtOut), denom), ONE);
        }

        if (u256.gt(amtIn, maxIn)) throw new Revert('Exceeds max input');

        // update reserves
        if (!u256.eq(zeroForOne, ZERO)) {
            this.poolReserve0.set(poolId, u256.add(r0, amtIn));
            this.poolReserve1.set(poolId, u256.sub(r1, amtOut));
        } else {
            this.poolReserve1.set(poolId, u256.add(r1, amtIn));
            this.poolReserve0.set(poolId, u256.sub(r0, amtOut));
        }

        const vol = this.poolVolume.get(poolId);
        this.poolVolume.set(poolId, u256.add(vol, amtIn));
        const tx = this.poolTxCount.get(poolId);
        this.poolTxCount.set(poolId, u256.add(tx, ONE));

        this.emitEvent(new SwapEvent(poolId, trader, amtIn, amtOut, zeroForOne));

        const w = new BytesWriter(32);
        w.writeU256(amtIn);
        return w;
    }

    // ── FLASH SWAP ────────────────────────────────────────────────────────────
    private flashSwap(calldata: Calldata): BytesWriter {
        const poolId: u256    = calldata.readU256();
        const amt0: u256      = calldata.readU256();
        const amt1: u256      = calldata.readU256();
        const borrower: Address = Blockchain.tx.sender;

        this._requireActive(poolId);

        const fee  = this.poolFee.get(poolId);
        const r0   = this.poolReserve0.get(poolId);
        const r1   = this.poolReserve1.get(poolId);

        if (u256.gt(amt0, r0) || u256.gt(amt1, r1)) throw new Revert('Exceeds reserves');

        // fee on borrowed amounts
        const fee0 = u256.div(u256.mul(amt0, fee), FEE_DENOM);
        const fee1 = u256.div(u256.mul(amt1, fee), FEE_DENOM);

        // repayment must satisfy: (r0 + repay0) * (r1 + repay1) >= r0 * r1
        const repay0 = u256.add(amt0, fee0);
        const repay1 = u256.add(amt1, fee1);

        // verify k invariant: new_r0 * new_r1 >= r0 * r1
        const newR0 = u256.add(u256.sub(r0, amt0), repay0);
        const newR1 = u256.add(u256.sub(r1, amt1), repay1);
        const newK  = u256.mul(newR0, newR1);
        const oldK  = u256.mul(r0, r1);
        if (u256.lt(newK, oldK)) throw new Revert('K invariant violated');

        this.poolReserve0.set(poolId, newR0);
        this.poolReserve1.set(poolId, newR1);

        const tf = this.totalFees.get(GLOBAL_KEY);
        this.totalFees.set(GLOBAL_KEY, u256.add(tf, u256.add(fee0, fee1)));

        this.emitEvent(new FlashSwapEvent(poolId, borrower, amt0, amt1, u256.add(fee0, fee1)));

        const w = new BytesWriter(96);
        w.writeU256(repay0);
        w.writeU256(repay1);
        w.writeU256(u256.add(fee0, fee1));
        return w;
    }

    // ── VIEWS ─────────────────────────────────────────────────────────────────
    private getPoolInfo(calldata: Calldata): BytesWriter {
        const poolId: u256 = calldata.readU256();
        const w = new BytesWriter(256);
        w.writeU256(this.poolReserve0.get(poolId));
        w.writeU256(this.poolReserve1.get(poolId));
        w.writeU256(this.poolLPSupply.get(poolId));
        w.writeU256(this.poolFee.get(poolId));
        w.writeU256(this.poolVolume.get(poolId));
        w.writeU256(this.poolTxCount.get(poolId));
        w.writeU256(this.poolActive.get(poolId));
        w.writeU256(this.poolCount.get(GLOBAL_KEY));
        return w;
    }

    private getPrice(calldata: Calldata): BytesWriter {
        const poolId: u256 = calldata.readU256();
        const r0 = this.poolReserve0.get(poolId);
        const r1 = this.poolReserve1.get(poolId);
        // price0 = r1/r0 * 1e18
        const PRECISION: u256 = u256.fromU32(1000000000); // 1e9 (avoid overflow)
        let price0: u256 = ZERO;
        let price1: u256 = ZERO;
        if (!u256.eq(r0, ZERO)) price0 = u256.div(u256.mul(r1, PRECISION), r0);
        if (!u256.eq(r1, ZERO)) price1 = u256.div(u256.mul(r0, PRECISION), r1);
        const w = new BytesWriter(64);
        w.writeU256(price0);
        w.writeU256(price1);
        return w;
    }

    private getAmountOut(calldata: Calldata): BytesWriter {
        const poolId: u256     = calldata.readU256();
        const amtIn: u256      = calldata.readU256();
        const zeroForOne: u256 = calldata.readU256();
        const fee    = this.poolFee.get(poolId);
        const r0     = this.poolReserve0.get(poolId);
        const r1     = this.poolReserve1.get(poolId);
        const amtInNet = u256.div(u256.mul(amtIn, u256.sub(FEE_DENOM, fee)), FEE_DENOM);
        let amtOut: u256;
        if (!u256.eq(zeroForOne, ZERO)) {
            amtOut = u256.eq(r0, ZERO) ? ZERO : u256.div(u256.mul(r1, amtInNet), u256.add(r0, amtInNet));
        } else {
            amtOut = u256.eq(r1, ZERO) ? ZERO : u256.div(u256.mul(r0, amtInNet), u256.add(r1, amtInNet));
        }
        const w = new BytesWriter(32);
        w.writeU256(amtOut);
        return w;
    }

    private getLPBalance(calldata: Calldata): BytesWriter {
        const provider: Address = calldata.readAddress();
        const poolId: u256      = calldata.readU256();
        const lpKey = compositeKey(provider, u256ToU64(poolId) as u32);
        const bal   = this.lpBalance.get(lpKey);
        const total = this.poolLPSupply.get(poolId);
        const w = new BytesWriter(64);
        w.writeU256(bal);
        w.writeU256(total);
        return w;
    }

    // ── HELPERS ───────────────────────────────────────────────────────────────
    private _requireActive(poolId: u256): void {
        const cnt = this.poolCount.get(GLOBAL_KEY);
        if (u256.eq(poolId, ZERO) || u256.gt(poolId, cnt)) throw new Revert('Pool not found');
        if (u256.eq(this.poolActive.get(poolId), ZERO)) throw new Revert('Pool inactive');
    }
}
