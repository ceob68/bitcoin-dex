# BTC Oracle Net — Decentralized Oracle Network on Bitcoin L1

First decentralized oracle network on Bitcoin L1. Stake BTC to register as an oracle node, submit USDT price feeds, earn rewards per report, and get slashed for inaccurate submissions. Powered by OP_NET smart contracts.

## Contract
`opt1sqzmpa6regh8mtgkc34ds3nxrtz7pgspvrv8mp7qt`

## Features
- Register as oracle node with BTC stake
- Submit USDT price reports to any feed
- Aggregate prices on-chain (average of all submissions)
- Earn 10 sats per accepted report
- Slash inaccurate oracles (stake + reputation penalty)
- Claim accumulated rewards
- Create new USDT price feeds on Bitcoin L1

## Stack
- Smart Contract: AssemblyScript → WASM · OP_NET Bitcoin L1
- Frontend: Vanilla HTML/CSS/JS · Single file
- Deploy: Vercel

## Live
https://bitcoin-oracle.vercel.app
