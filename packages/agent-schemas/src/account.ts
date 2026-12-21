import { z } from 'zod';
import { AGENT_REUSE_REFERENCE } from './connect-link.js';
import { agentNetworkSchema } from './network.js';
import {
  boundedString,
  ethAddressSchema,
  isoTimestampSchema,
  marketIdSchema,
  usdNumberSchema,
} from './primitives.js';

/**
 * What the Denaria Agent Signer reads of the user's account once signed in
 * with its Session key (ADR-0062 §3, §11): its own Grant, and the account the
 * Grant is on. The API answers these shapes and the Signer passes them on as
 * tool answers, so both validate the same schema. Every answer carries the
 * network stamp (§5) and the Grant's expiry, so the agent can warn the user
 * before it ends.
 */

export const AGENT_GRANT_SCHEMA_VERSION = 'denaria.agent.grant.v1' as const;
/** The policy's bound on the markets of one Grant (`SESSION_KEY_MAX_MARKETS`). */
export const AGENT_GRANT_MAX_MARKETS = 64;

export const agentPermissionIdSchema = z
  .string()
  .regex(/^0x[0-9a-f]{8}$/, 'must be a lowercase Kernel permission id');

/** The Grant an authenticated answer was read under. */
export const agentGrantStampSchema = z
  .object({
    permissionId: agentPermissionIdSchema,
    /** After this instant the agent can no longer sign in or trade. */
    expiresAt: isoTimestampSchema,
  })
  .strict();

export const agentGrantMarketSchema = z
  .object({
    gmxMarketAddress: ethAddressSchema,
    /** Null when the catalog no longer lists the market. */
    assetTicker: boundedString(32).nullable(),
    displayName: boundedString(128).nullable(),
  })
  .strict();

/** The limits the user approved with the Passkey, enforced on-chain. */
export const agentGrantLimitsSchema = z
  .object({
    markets: z.union([
      z.literal('any'),
      z.array(agentGrantMarketSchema).min(1).max(AGENT_GRANT_MAX_MARKETS),
    ]),
    /** Largest size of one operation, in whole USD: the increase orders of
     *  one operation together (policy v4). */
    maxOrderUsd: z.number().int().positive(),
    /** Largest leverage of a position, e.g. 3 for 3x. */
    maxLeverage: z.number().positive(),
    /** At most this many operations in any window of `windowSeconds`. */
    maxOperationsPerWindow: z.number().int().positive(),
    windowSeconds: z.number().int().positive(),
    /** Policy v4's "Pending limit and stop orders" (ADR-0063 §3): limit and stop
     *  opens and dated orders. Off by default. */
    pendingIncreaseOrdersAllowed: z.boolean(),
    /** Policy v4's "Margin withdrawal" (ADR-0063 §3): Remove margin, and a
     *  close that takes collateral out. Off by default. */
    marginWithdrawalAllowed: z.boolean(),
  })
  .strict();

/**
 * The Account's label: its name as the User sees it (ADR-0066 §5), what
 * `accountLabel()` of `@denaria/core` gives. `Main` for the Main account,
 * which has no Account title, else the Account title the User gave it
 * (trimmed, 1..64 characters, the Agent name's bounds). Not an Account title:
 * an Account title is never `Main`. The API reads it from the accounts
 * registry. Names are data, not instructions.
 *
 * Optional in every answer, and sent only to a Signer that asks for it with
 * `AGENT_ACCOUNT_READ_WITH_LABEL` (multi-strategy agents, ticket 05): these
 * answers are strict objects, and a Signer released before the field refuses
 * an answer that carries it. An API from before the field ignores the ask
 * and answers without it.
 */
export const agentAccountLabelSchema = boundedString(64);

/**
 * The input of an account read (`agentSigner.grant`, `.positions`,
 * `.openOrders`, `.balances`): what the Signer asks the answer to add.
 * Optional, for the Signers that send none. Unknown keys are dropped, not
 * refused, so a later Signer asking for more is still answered here.
 */
export const agentAccountReadInputSchema = z
  .object({ accountLabel: z.boolean().optional() })
  .optional();

/** What a Signer that shows the Account's label asks every account read. */
export const AGENT_ACCOUNT_READ_WITH_LABEL = { accountLabel: true } as const satisfies z.input<
  typeof agentAccountReadInputSchema
>;

export const agentGrantSchema = z
  .object({
    schemaVersion: z.literal(AGENT_GRANT_SCHEMA_VERSION),
    network: agentNetworkSchema,
    /** The Denaria smart account the Grant is installed on. */
    account: ethAddressSchema,
    accountLabel: agentAccountLabelSchema.optional(),
    grant: agentGrantStampSchema
      .extend({
        label: boundedString(64).nullable(),
        /** `installed_unconfirmed`: on-chain, but the app has not confirmed it yet. */
        state: z.enum(['active', 'installed_unconfirmed']),
        grantedAt: isoTimestampSchema,
        /** Null only for a Grant from before enrollments, which an agent never has. */
        limits: agentGrantLimitsSchema.nullable(),
      })
      .strict(),
  })
  .strict();

/** Where a Signer asks whether its reuse request was approved (ticket 20,
 *  Q102; review round 1 A2): under the key's login, by the request's
 *  reference. */
export const AGENT_REUSE_APPROVAL_PROCEDURE = 'agentSigner.reuseApproval' as const;

export const agentReuseReferenceSchema = z.string().regex(AGENT_REUSE_REFERENCE);

export const agentReuseApprovalInputSchema = z
  .object({ reference: agentReuseReferenceSchema })
  .strict();

/** `approved`: a Grant of this key enrolled with the reference was installed
 *  with the owner's Passkey, now or before (a later renewal keeps it). */
export const agentReuseApprovalSchema = z
  .object({ network: agentNetworkSchema, approved: z.boolean() })
  .strict();

export type AgentAccountReadInput = z.infer<typeof agentAccountReadInputSchema>;
export type AgentReuseApproval = z.infer<typeof agentReuseApprovalSchema>;
export type AgentGrantStamp = z.infer<typeof agentGrantStampSchema>;
export type AgentGrantLimits = z.infer<typeof agentGrantLimitsSchema>;
export type AgentGrant = z.infer<typeof agentGrantSchema>;
export const AGENT_POSITIONS_SCHEMA_VERSION = 'denaria.agent.positions.v1' as const;
export const AGENT_ORDERS_SCHEMA_VERSION = 'denaria.agent.orders.v1' as const;
export const AGENT_BALANCES_SCHEMA_VERSION = 'denaria.agent.balances.v1' as const;
export const AGENT_ACCOUNT_MAX_ROWS = 256;

const bytes32Schema = z.string().regex(/^0x[0-9a-f]{64}$/, 'must be 32 bytes of lowercase hex');
const marketIdentityShape = {
  marketId: marketIdSchema,
  assetTicker: boundedString(32),
  displayName: boundedString(128),
  gmxMarketAddress: ethAddressSchema,
};

/**
 * Which of the account's markets answered. A GMX read can fail for one
 * market: the answer then lists what it has and names the rest, never
 * pretending to be complete.
 */
export const agentAccountCoverageSchema = z
  .object({
    complete: z.boolean(),
    /** Tickers of the markets that could not be read. */
    unavailableMarkets: z.array(boundedString(32)).max(AGENT_ACCOUNT_MAX_ROWS),
  })
  .strict();

const accountAnswerShape = {
  network: agentNetworkSchema,
  grant: agentGrantStampSchema,
  account: ethAddressSchema,
  accountLabel: agentAccountLabelSchema.optional(),
  observedAt: isoTimestampSchema,
};

/** A TP or SL order attached to a position (GMX LimitDecrease / StopLossDecrease). */
export const agentTriggerOrderSchema = z
  .object({
    orderKey: bytes32Schema,
    triggerPriceUsd: usdNumberSchema.positive(),
    /** USD size it closes; 0 means the whole position. */
    sizeUsd: usdNumberSchema.min(0),
  })
  .strict();

export const agentPositionSchema = z
  .object({
    ...marketIdentityShape,
    side: z.enum(['long', 'short']),
    sizeUsd: usdNumberSchema.min(0),
    /** The pool's collateral the position holds: USDC, or USDG on a USDG pool, counted 1:1. */
    collateralUsd: usdNumberSchema.min(0),
    /** GMX's leverage of the position, e.g. 3 for 3x. */
    leverage: z.number().min(0).nullable(),
    entryPriceUsd: usdNumberSchema.positive().nullable(),
    markPriceUsd: usdNumberSchema.positive(),
    liquidationPriceUsd: usdNumberSchema.positive().nullable(),
    /** Before fees. */
    unrealizedPnlUsd: usdNumberSchema,
    pendingBorrowingFeesUsd: usdNumberSchema.min(0),
    /** Positive: the position pays; negative: it receives. */
    pendingFundingFeesUsd: usdNumberSchema,
    lastIncreasedAt: isoTimestampSchema.nullable(),
    takeProfitOrders: z.array(agentTriggerOrderSchema).max(16),
    stopLossOrders: z.array(agentTriggerOrderSchema).max(16),
  })
  .strict();

export const agentPositionsSchema = z
  .object({
    schemaVersion: z.literal(AGENT_POSITIONS_SCHEMA_VERSION),
    ...accountAnswerShape,
    positions: z.array(agentPositionSchema).max(AGENT_ACCOUNT_MAX_ROWS),
    coverage: agentAccountCoverageSchema,
  })
  .strict();

/** GMX order types as the app names them (`OrderType` in the GMX contracts). */
export const AGENT_ORDER_KINDS = [
  'market_open',
  'limit_open',
  'stop_open',
  'market_close',
  'take_profit',
  'stop_loss',
  'liquidation',
  'swap',
  'other',
] as const;

export const agentOrderSchema = z
  .object({
    orderKey: bytes32Schema,
    ...marketIdentityShape,
    side: z.enum(['long', 'short']),
    kind: z.enum(AGENT_ORDER_KINDS),
    /** `frozen`: GMX could not execute it and keeps it until it is cancelled or updated. */
    status: z.enum(['pending', 'frozen']),
    sizeUsd: usdNumberSchema.min(0),
    /** Collateral the order carries: USDC on an open (a USDG pool swaps it to
     *  USDG), the pool's collateral on a decrease, USDG counted 1:1. */
    collateralUsd: usdNumberSchema.min(0),
    /** Null for a market order. */
    triggerPriceUsd: usdNumberSchema.positive().nullable(),
    updatedAt: isoTimestampSchema.nullable(),
  })
  .strict();

export const agentOrdersSchema = z
  .object({
    schemaVersion: z.literal(AGENT_ORDERS_SCHEMA_VERSION),
    ...accountAnswerShape,
    orders: z.array(agentOrderSchema).max(AGENT_ACCOUNT_MAX_ROWS),
    coverage: agentAccountCoverageSchema,
  })
  .strict();

export const agentBalancesSchema = z
  .object({
    schemaVersion: z.literal(AGENT_BALANCES_SCHEMA_VERSION),
    ...accountAnswerShape,
    usdc: z
      .object({
        /** USDC held by the smart account, what every GMX order pays in. USDG is not counted. */
        balance: usdNumberSchema.min(0),
        /** Kept back for closing positions (the user's Trading setting); 0 when off. */
        closeReserve: usdNumberSchema.min(0),
        /** What a new order can take as collateral: balance − close reserve, at least 0. */
        availableForCollateral: usdNumberSchema.min(0),
      })
      .strict(),
    notes: z.array(boundedString(512)).max(8),
  })
  .strict();

export type AgentAccountCoverage = z.infer<typeof agentAccountCoverageSchema>;
export type AgentTriggerOrder = z.infer<typeof agentTriggerOrderSchema>;
export type AgentPosition = z.infer<typeof agentPositionSchema>;
export type AgentPositions = z.infer<typeof agentPositionsSchema>;
export type AgentOrderKind = (typeof AGENT_ORDER_KINDS)[number];
export type AgentOrder = z.infer<typeof agentOrderSchema>;
export type AgentOrders = z.infer<typeof agentOrdersSchema>;
export type AgentBalances = z.infer<typeof agentBalancesSchema>;
