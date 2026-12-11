
# TradeStack API — FinTech Backend Platform

A production-style FinTech backend designed for trading account
management, financial transactions, customer onboarding,
real-time market data, and AI-powered financial assistance.

[![Frontend](https://img.shields.io/badge/Live_Demo-000000?style=for-the-badge&logo=vercel)](https://ai-trading-platfrom.vercel.app/)

## Overview

TradeStack API is an independently developed backend project
demonstrating financial domain modeling, scalable API architecture,
database design, security, and third-party integrations.

It serves as the backend for the TradePro trading platform.

## Technology Stack

![Node.js](https://img.shields.io/badge/Node.js-339933?style=flat-square&logo=nodedotjs&logoColor=white)
![TypeScript](https://img.shields.io/badge/TypeScript-3178C6?style=flat-square&logo=typescript&logoColor=white)
![Express](https://img.shields.io/badge/Express.js-000000?style=flat-square&logo=express)
![PostgreSQL](https://img.shields.io/badge/PostgreSQL-4169E1?style=flat-square&logo=postgresql&logoColor=white)
![Prisma](https://img.shields.io/badge/Prisma-2D3748?style=flat-square&logo=prisma)
![Redis](https://img.shields.io/badge/Redis-DC382D?style=flat-square&logo=redis&logoColor=white)
![Stripe](https://img.shields.io/badge/Stripe-635BFF?style=flat-square&logo=stripe&logoColor=white)

| Layer | Technologies |
|---|---|
| Runtime | Node.js 22+ |
| Framework | Express.js 5 |
| Language | TypeScript |
| Database | PostgreSQL |
| ORM | Prisma 7 |
| Authentication | JWT (JOSE), Argon2 |
| Validation | Zod |
| Security | Helmet, CORS, Rate Limiting |
| Queue Infrastructure | Redis, BullMQ |
| Real-Time Communication | WebSocket |
| Payment Integration | Stripe |
| AI Integration | Google Gemini |
| Email | SendGrid |
| Testing | Vitest |

## Financial Domain Design

- Customer registration and KYC lifecycle modeling
- Trading account and balance management
- Deposit, withdrawal, and internal transfer models
- Multi-currency transactions and exchange rate tracking
- Withdrawal approval and reserved balance management
- Payment and payout provider abstraction
- Transaction idempotency and duplicate reference protection
- KYC agreement documents and signing audit information

## Engineering Highlights

### Financial Precision

PostgreSQL Decimal fields are used to model monetary values
and exchange rates, avoiding floating-point precision issues.

### Idempotency

The database models client-supplied idempotency keys,
request hashes, and operation status to support duplicate
financial request protection.

### Payment Provider Abstraction

Financial transaction models are separated from payment
providers, allowing additional payment gateways to be
introduced without redesigning the core transaction model.

### Database Design

Relational models, unique constraints, indexes, and explicit
transaction lifecycle statuses support financial data integrity.

## High-Level Architecture

```mermaid
flowchart TD
    A[TradePro Frontend] --> B[Express REST API]
    A <--> C[WebSocket Layer]
    B --> D[Financial Domain Services]
    D --> E[Prisma ORM]
    E --> F[(PostgreSQL)]
    D --> G[Payment Providers]
    G --> H[Stripe]
    B --> I[AI Integration]
    I --> J[Google Gemini]
    B --> K[Background Jobs]
    K --> L[Redis / BullMQ]
```

## Getting Started

### Prerequisites

- Node.js 22.12 or later
- PostgreSQL
- Redis for queue-related functionality
- Required third-party service credentials

### Installation

```bash
git clone https://github.com/khurshed52/tradestack-api.git
cd tradestack-api
npm install
```

Create a local `.env` file using `.env.example` as a starting
point. Configure your database and required service credentials.

```bash
npm run prisma:generate
npm run prisma:migrate
npm run dev
```

## Available Commands

| Command | Description |
|---|---|
| npm run dev | Start development server |
| npm run build | Generate Prisma client and compile TypeScript |
| npm start | Start compiled application |
| npm run typecheck | Run TypeScript type checking |
| npm run prisma:generate | Generate Prisma client |
| npm run prisma:validate | Validate Prisma schema |
| npm run prisma:migrate | Run development database migrations |

## Roadmap

- AI agents and agentic workflows
- Extended automated testing
- Additional payment provider integrations
- MT4/MT5 platform integration

## Related Project

[TradePro — AI-Powered Trading Platform](https://github.com/khurshed52/ai-trading-platfrom)

## Author

**Khurshed Khan**

Senior Frontend & Full-Stack Developer | 9+ Years of Experience

FinTech | Forex | UAE Government | AI Integration

- [Portfolio](https://www.khurshedkhan.dev/)
- [GitHub](https://github.com/khurshed52)

## Disclaimer

This is an independent engineering portfolio project,
not a licensed brokerage or production financial service.


## CI/CD Pipeline

TradePro backend uses GitHub Actions for continuous integration.

Every pull request to `main` runs:
- TypeScript validation
- Automated regression tests
- Backend build

The `main` branch is protected by required CI checks.

After CI checks pass on `main`, Render automatically deploys the backend.