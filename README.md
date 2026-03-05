# BTC DEX — Automated Market Maker on Bitcoin L1

First AMM DEX on Bitcoin L1. Constant product x·y=k formula. Swap tokens, provide liquidity, earn fees, and execute flash swaps — all on Bitcoin L1 via OP_NET smart contracts.

## Contract
`opt1sqqhv2fkhmfn76zdkge4f0uxgreytpqvymq68nj9c`

## Features
- x·y=k constant product AMM
- Swap tokens with real-time price impact
- Add/Remove liquidity — earn LP fees
- Flash Swaps — borrow with zero collateral, repay in same block
- Create new pools with custom fee tiers (0.01% to 1.00%)
- AMM curve visualization in real-time

## Stack
- Smart Contract: AssemblyScript → WASM · OP_NET Bitcoin L1
- Frontend: Vanilla HTML/CSS/JS · Single file
- Deploy: Vercel

## Live
https://bitcoin-dex.vercel.app
