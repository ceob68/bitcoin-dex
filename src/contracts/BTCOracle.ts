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

function u256ToAddr(val: u256): Address {
    const bytes = val.toBytes();
    const addr = new Uint8Array(32);
    for (let i = 0; i < 32; i++) addr[i] = bytes[i];
    return changetype<Address>(addr);
}

function compositeKey(addr: Address, id: u32): u256 {
    return u256.add(addrToU256(addr), u256.fromU32(id));
}

function u256ToU64(v: u256): u64 {
    const b = v.toBytes();
    let r: u64 = 0;
    for (let i = 0; i < 8; i++) r |= (<u64>b[i]) << (<u64>(i * 8));
    return r;
}

// ── STORAGE POINTERS ────────────────────────────────────────────────────────
const pOracleCount:     u16 = Blockchain.nextPointer;
const pOracleStake:     u16 = Blockchain.nextPointer;
const pOracleActive:    u16 = Blockchain.nextPointer;
const pOracleReputation:u16 = Blockchain.nextPointer;
const pFeedCount:       u16 = Blockchain.nextPointer;
const pFeedLatestPrice: u16 = Blockchain.nextPointer;
const pFeedLatestBlock: u16 = Blockchain.nextPointer;
const pFeedTotalReports:u16 = Blockchain.nextPointer;
const pSubmission:      u16 = Blockchain.nextPointer;
const pSubmissionBlock: u16 = Blockchain.nextPointer;
const pRoundPrice:      u16 = Blockchain.nextPointer;
const pRoundCount:      u16 = Blockchain.nextPointer;
const pSlashed:         u16 = Blockchain.nextPointer;
const pRewards:         u16 = Blockchain.nextPointer;
const pMinStake:        u16 = Blockchain.nextPointer;
const pDeviation:       u16 = Blockchain.nextPointer;

const GLOBAL_KEY: u256 = u256.fromU32(1);
const ZERO: u256       = u256.fromU32(0);
const ONE: u256        = u256.fromU32(1);

// Default min stake: 1000 satoshis represented as u256
const DEFAULT_MIN_STAKE: u256 = u256.fromU32(1000);
// Default max deviation: 500 = 5% (basis points * 100)
const DEFAULT_DEVIATION: u256 = u256.fromU32(500);

// ── EVENTS ───────────────────────────────────────────────────────────────────

class OracleRegisteredEvent extends NetEvent {
    constructor(oracleAddr: Address, stake: u256) {
        const w = new BytesWriter(64);
        w.writeAddress(oracleAddr);
        w.writeU256(stake);
        super('OracleRegistered', w);
    }
}

class OracleSlashedEvent extends NetEvent {
    constructor(oracleAddr: Address, amount: u256, reason: u256) {
        const w = new BytesWriter(96);
        w.writeAddress(oracleAddr);
        w.writeU256(amount);
        w.writeU256(reason);
        super('OracleSlashed', w);
    }
}

class FeedCreatedEvent extends NetEvent {
    constructor(feedId: u256, creator: Address) {
        const w = new BytesWriter(64);
        w.writeU256(feedId);
        w.writeAddress(creator);
        super('FeedCreated', w);
    }
}

class PriceSubmittedEvent extends NetEvent {
    constructor(feedId: u256, oracle: Address, price: u256, blockNum: u256) {
        const w = new BytesWriter(128);
        w.writeU256(feedId);
        w.writeAddress(oracle);
        w.writeU256(price);
        w.writeU256(blockNum);
        super('PriceSubmitted', w);
    }
}

class PriceAggregatedEvent extends NetEvent {
    constructor(feedId: u256, price: u256, reporters: u256, blockNum: u256) {
        const w = new BytesWriter(128);
        w.writeU256(feedId);
        w.writeU256(price);
        w.writeU256(reporters);
        w.writeU256(blockNum);
        super('PriceAggregated', w);
    }
}

class RewardClaimedEvent extends NetEvent {
    constructor(oracle: Address, amount: u256) {
        const w = new BytesWriter(64);
        w.writeAddress(oracle);
        w.writeU256(amount);
        super('RewardClaimed', w);
    }
}

class StakeWithdrawnEvent extends NetEvent {
    constructor(oracle: Address, amount: u256) {
        const w = new BytesWriter(64);
        w.writeAddress(oracle);
        w.writeU256(amount);
        super('StakeWithdrawn', w);
    }
}

// ── CONTRACT ─────────────────────────────────────────────────────────────────

@final
export class BTCOracle extends OP_NET {
    private oracleCount:      StoredMapU256 = new StoredMapU256(pOracleCount);
    private oracleStake:      StoredMapU256 = new StoredMapU256(pOracleStake);
    private oracleActive:     StoredMapU256 = new StoredMapU256(pOracleActive);
    private oracleReputation: StoredMapU256 = new StoredMapU256(pOracleReputation);
    private feedCount:        StoredMapU256 = new StoredMapU256(pFeedCount);
    private feedLatestPrice:  StoredMapU256 = new StoredMapU256(pFeedLatestPrice);
    private feedLatestBlock:  StoredMapU256 = new StoredMapU256(pFeedLatestBlock);
    private feedTotalReports: StoredMapU256 = new StoredMapU256(pFeedTotalReports);
    private submission:       StoredMapU256 = new StoredMapU256(pSubmission);
    private submissionBlock:  StoredMapU256 = new StoredMapU256(pSubmissionBlock);
    private roundPrice:       StoredMapU256 = new StoredMapU256(pRoundPrice);
    private roundCount:       StoredMapU256 = new StoredMapU256(pRoundCount);
    private slashed:          StoredMapU256 = new StoredMapU256(pSlashed);
    private rewards:          StoredMapU256 = new StoredMapU256(pRewards);
    private minStake:         StoredMapU256 = new StoredMapU256(pMinStake);
    private deviation:        StoredMapU256 = new StoredMapU256(pDeviation);

    constructor() { super(); }

    public override onDeployment(_calldata: Calldata): void {
        this.oracleCount.set(GLOBAL_KEY, ZERO);
        this.feedCount.set(GLOBAL_KEY, ZERO);
        this.minStake.set(GLOBAL_KEY, DEFAULT_MIN_STAKE);
        this.deviation.set(GLOBAL_KEY, DEFAULT_DEVIATION);
    }

    public override execute(method: u32, calldata: Calldata): BytesWriter {
        switch (method) {
            case 0x52454F52: return this.registerOracle(calldata);
            case 0x57445354: return this.withdrawStake(calldata);
            case 0x43524644: return this.createFeed();
            case 0x53424D54: return this.submitPrice(calldata);
            case 0x41474752: return this.aggregatePrice(calldata);
            case 0x534C5348: return this.slashOracle(calldata);
            case 0x434C5257: return this.claimReward();
            case 0x47544C50: return this.getLatestPrice(calldata);
            case 0x474F494E: return this.getOracleInfo(calldata);
            case 0x47464E46: return this.getFeedInfo(calldata);
            default: throw new Revert('Unknown method');
        }
    }

    // ── REGISTER ORACLE ───────────────────────────────────────────────────
    private registerOracle(calldata: Calldata): BytesWriter {
        const oracle: Address  = Blockchain.tx.sender;
        const stakeAmt: u256   = calldata.readU256();
        const minS             = this.minStake.get(GLOBAL_KEY);

        if (u256.lt(stakeAmt, minS)) throw new Revert('Stake below minimum');

        const oKey = addrToU256(oracle);
        if (!u256.eq(this.oracleActive.get(oKey), ZERO)) throw new Revert('Already registered');

        const cur   = this.oracleCount.get(GLOBAL_KEY);
        const newId = u256.add(cur, ONE);
        this.oracleCount.set(GLOBAL_KEY, newId);

        this.oracleStake.set(oKey, stakeAmt);
        this.oracleActive.set(oKey, ONE);
        this.oracleReputation.set(oKey, u256.fromU32(100)); // start at 100

        this.emitEvent(new OracleRegisteredEvent(oracle, stakeAmt));

        const w = new BytesWriter(32);
        w.writeU256(newId);
        return w;
    }

    // ── WITHDRAW STAKE ────────────────────────────────────────────────────
    private withdrawStake(calldata: Calldata): BytesWriter {
        const oracle: Address = Blockchain.tx.sender;
        const amount: u256    = calldata.readU256();
        const oKey            = addrToU256(oracle);

        if (u256.eq(this.oracleActive.get(oKey), ZERO)) throw new Revert('Not registered');

        const stake = this.oracleStake.get(oKey);
        if (u256.gt(amount, stake)) throw new Revert('Insufficient stake');

        const newStake = u256.sub(stake, amount);
        const minS     = this.minStake.get(GLOBAL_KEY);

        // if remaining stake < min, deactivate oracle
        if (u256.lt(newStake, minS)) {
            this.oracleActive.set(oKey, ZERO);
        }
        this.oracleStake.set(oKey, newStake);

        this.emitEvent(new StakeWithdrawnEvent(oracle, amount));

        const w = new BytesWriter(32);
        w.writeU256(newStake);
        return w;
    }

    // ── CREATE FEED ───────────────────────────────────────────────────────
    private createFeed(): BytesWriter {
        const creator: Address = Blockchain.tx.sender;
        const cur    = this.feedCount.get(GLOBAL_KEY);
        const newId  = u256.add(cur, ONE);
        this.feedCount.set(GLOBAL_KEY, newId);

        this.feedLatestPrice.set(newId, ZERO);
        this.feedLatestBlock.set(newId, ZERO);
        this.feedTotalReports.set(newId, ZERO);
        this.roundCount.set(newId, ZERO);

        this.emitEvent(new FeedCreatedEvent(newId, creator));

        const w = new BytesWriter(32);
        w.writeU256(newId);
        return w;
    }

    // ── SUBMIT PRICE ──────────────────────────────────────────────────────
    private submitPrice(calldata: Calldata): BytesWriter {
        const oracle: Address   = Blockchain.tx.sender;
        const feedIdU256: u256  = calldata.readU256();
        const price: u256       = calldata.readU256();

        const oKey = addrToU256(oracle);
        if (u256.eq(this.oracleActive.get(oKey), ZERO)) throw new Revert('Oracle not active');
        if (u256.eq(price, ZERO)) throw new Revert('Zero price');

        const feedCount = this.feedCount.get(GLOBAL_KEY);
        if (u256.eq(feedIdU256, ZERO) || u256.gt(feedIdU256, feedCount))
            throw new Revert('Invalid feed');

        const nowU64: u64 = Blockchain.block.number;
        const blockU256   = new u256(nowU64, 0, 0, 0);
        const feedId      = <u32>u256ToU64(feedIdU256);

        // store submission: composite key oracle+feed
        const sKey = compositeKey(oracle, feedId);
        this.submission.set(sKey, price);
        this.submissionBlock.set(sKey, blockU256);

        // update total reports
        const tr = this.feedTotalReports.get(feedIdU256);
        this.feedTotalReports.set(feedIdU256, u256.add(tr, ONE));

        // update reputation
        const rep = this.oracleReputation.get(oKey);
        if (u256.lt(rep, u256.fromU32(1000))) {
            this.oracleReputation.set(oKey, u256.add(rep, ONE));
        }

        // accumulate rewards
        const reward = u256.fromU32(10); // 10 sat per report
        const cur    = this.rewards.get(oKey);
        this.rewards.set(oKey, u256.add(cur, reward));

        this.emitEvent(new PriceSubmittedEvent(feedIdU256, oracle, price, blockU256));

        const w = new BytesWriter(32);
        w.writeU256(price);
        return w;
    }

    // ── AGGREGATE PRICE ───────────────────────────────────────────────────
    // Called by anyone to finalize a round using the median of last N submissions
    // We approximate median with a stored running sum + count
    private aggregatePrice(calldata: Calldata): BytesWriter {
        const feedIdU256: u256 = calldata.readU256();
        const sumPrices: u256  = calldata.readU256(); // sum of submitted prices this round
        const numOracles: u256 = calldata.readU256(); // number of oracles submitting

        if (u256.eq(numOracles, ZERO)) throw new Revert('No oracles');

        const feedCount = this.feedCount.get(GLOBAL_KEY);
        if (u256.eq(feedIdU256, ZERO) || u256.gt(feedIdU256, feedCount))
            throw new Revert('Invalid feed');

        // compute average (TWAP-style aggregation)
        const avgPrice = u256.div(sumPrices, numOracles);

        // validate against previous price (deviation check)
        const prevPrice = this.feedLatestPrice.get(feedIdU256);
        if (!u256.eq(prevPrice, ZERO)) {
            const maxDev = this.deviation.get(GLOBAL_KEY);
            // Check: |avg - prev| / prev * 10000 <= maxDev
            const diff = u256.gt(avgPrice, prevPrice)
                ? u256.sub(avgPrice, prevPrice)
                : u256.sub(prevPrice, avgPrice);
            const devBP = u256.div(u256.mul(diff, u256.fromU32(10000)), prevPrice);
            if (u256.gt(devBP, maxDev)) throw new Revert('Price deviation too high');
        }

        const nowU64: u64 = Blockchain.block.number;
        const blockU256   = new u256(nowU64, 0, 0, 0);

        this.feedLatestPrice.set(feedIdU256, avgPrice);
        this.feedLatestBlock.set(feedIdU256, blockU256);

        // increment round
        const rc = this.roundCount.get(feedIdU256);
        const newRound = u256.add(rc, ONE);
        this.roundCount.set(feedIdU256, newRound);
        this.roundPrice.set(u256.add(feedIdU256, u256.mul(newRound, u256.fromU32(1000))), avgPrice);

        this.emitEvent(new PriceAggregatedEvent(feedIdU256, avgPrice, numOracles, blockU256));

        const w = new BytesWriter(64);
        w.writeU256(avgPrice);
        w.writeU256(newRound);
        return w;
    }

    // ── SLASH ORACLE ──────────────────────────────────────────────────────
    private slashOracle(calldata: Calldata): BytesWriter {
        const target: Address  = calldata.readAddress();
        const amount: u256     = calldata.readU256();
        const reason: u256     = calldata.readU256();

        const tKey  = addrToU256(target);
        const stake = this.oracleStake.get(tKey);
        if (u256.eq(stake, ZERO)) throw new Revert('No stake to slash');

        const slashAmt = u256.gt(amount, stake) ? stake : amount;
        this.oracleStake.set(tKey, u256.sub(stake, slashAmt));

        // reduce reputation
        const rep    = this.oracleReputation.get(tKey);
        const newRep = u256.gt(rep, u256.fromU32(20)) ? u256.sub(rep, u256.fromU32(20)) : ZERO;
        this.oracleReputation.set(tKey, newRep);

        // track slashed
        const prev = this.slashed.get(tKey);
        this.slashed.set(tKey, u256.add(prev, slashAmt));

        // deactivate if stake < min
        const minS = this.minStake.get(GLOBAL_KEY);
        if (u256.lt(u256.sub(stake, slashAmt), minS)) {
            this.oracleActive.set(tKey, ZERO);
        }

        this.emitEvent(new OracleSlashedEvent(target, slashAmt, reason));

        const w = new BytesWriter(32);
        w.writeU256(slashAmt);
        return w;
    }

    // ── CLAIM REWARD ──────────────────────────────────────────────────────
    private claimReward(): BytesWriter {
        const oracle: Address = Blockchain.tx.sender;
        const oKey            = addrToU256(oracle);
        const reward          = this.rewards.get(oKey);

        if (u256.eq(reward, ZERO)) throw new Revert('No rewards');

        this.rewards.set(oKey, ZERO);
        this.emitEvent(new RewardClaimedEvent(oracle, reward));

        const w = new BytesWriter(32);
        w.writeU256(reward);
        return w;
    }

    // ── VIEWS ─────────────────────────────────────────────────────────────
    private getLatestPrice(calldata: Calldata): BytesWriter {
        const feedIdU256: u256 = calldata.readU256();

        const w = new BytesWriter(128);
        w.writeU256(this.feedLatestPrice.get(feedIdU256));
        w.writeU256(this.feedLatestBlock.get(feedIdU256));
        w.writeU256(this.feedTotalReports.get(feedIdU256));
        w.writeU256(this.roundCount.get(feedIdU256));
        return w;
    }

    private getOracleInfo(calldata: Calldata): BytesWriter {
        const target: Address = calldata.readAddress();
        const oKey            = addrToU256(target);

        const w = new BytesWriter(160);
        w.writeU256(this.oracleStake.get(oKey));
        w.writeU256(this.oracleActive.get(oKey));
        w.writeU256(this.oracleReputation.get(oKey));
        w.writeU256(this.rewards.get(oKey));
        w.writeU256(this.slashed.get(oKey));
        return w;
    }

    private getFeedInfo(calldata: Calldata): BytesWriter {
        const feedIdU256: u256 = calldata.readU256();

        const w = new BytesWriter(128);
        w.writeU256(this.feedLatestPrice.get(feedIdU256));
        w.writeU256(this.feedLatestBlock.get(feedIdU256));
        w.writeU256(this.feedTotalReports.get(feedIdU256));
        w.writeU256(this.feedCount.get(GLOBAL_KEY));
        return w;
    }
}
