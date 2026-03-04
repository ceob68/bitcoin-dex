# PerpForge ⚡

**The first perpetual futures protocol on Bitcoin Layer 1, powered by OP_NET.**

## What is PerpForge?

PerpForge brings the most powerful DeFi primitive — perpetual futures — to Bitcoin L1 for the first time. Trade BTC, MOTO, and PILL perps with up to 50× leverage using native BTC-margined collateral. No bridges. No wrapped tokens. Real Bitcoin.

## Features

- ⚡ **Perpetual Futures** — Long/Short with up to 50× leverage
- 💎 **Multi-Token Collateral** — BTC, MOTO, PILL as margin
- 📊 **vAMM Pricing** — Virtual AMM with fair price impact
- 🔄 **Funding Rate** — Every 144 blocks (~1 day), balances OI
- ⚠️ **Auto-Liquidation** — 5% margin threshold protection
- 🏦 **LP Pool** — Earn ~12.4% APR from trading fees
- 🛡️ **Zero Bad Debt** — Atomic revert protection for LPs
- 💰 **0.10% Fee** — Open + close, distributed to LPs

## Markets

| Market | Type | Max Leverage |
|--------|------|-------------|
| BTC/USDT | Perpetual | 50× |
| MOTO/USDT | OP_20 Perpetual | 50× |
| PILL/USDT | OP_20 Perpetual | 50× |
| ETH/USDT | Perpetual | 50× |

## Contract

- **Network:** Bitcoin L1 (OP_NET)
- **Address:** `opt1sqqwvzewmdwm6ech0lcd8zn5g2vz9j4spygg73dd0`
- **Fee:** 0.10% open + 0.10% close
- **Mainnet:** March 17, 2026

## Frontend

Live at: https://bitcoin-perpforge.vercel.app

## Built With

- [OP_NET](https://opnet.org) — Bitcoin L1 smart contracts
- AssemblyScript — Contract language (WASM)
- Vanilla HTML/CSS/JS — Frontend (no framework)

## License

MIT © 2026 ceob68
