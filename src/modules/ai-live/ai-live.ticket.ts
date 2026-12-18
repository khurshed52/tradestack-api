import { randomBytes, createHash } from "node:crypto";

interface LiveTicket {
  userId: string;
  sessionId?: string;
  expiresAt: number;
}

const TICKET_TTL_MS = 30_000;
const MAX_PENDING_TICKETS = 1000;

const tickets = new Map<string, LiveTicket>();

function hashTicket(ticket: string): string {
  return createHash("sha256")
    .update(ticket)
    .digest("hex");
}

export function createLiveTicket(
  userId: string,
  sessionId?: string,
): string {
  const now = Date.now();

  for (const [key, value] of tickets) {
    if (value.expiresAt <= now) {
      tickets.delete(key);
    }
  }

  if (tickets.size >= MAX_PENDING_TICKETS) {
    throw new Error("Ticket capacity reached");
  }

  const ticket = randomBytes(32).toString("hex");

  tickets.set(hashTicket(ticket), {
    userId,
    sessionId,
    expiresAt: now + TICKET_TTL_MS,
  });

  return ticket;
}

export function consumeLiveTicket(
  ticket: string,
): LiveTicket | null {
  const key = hashTicket(ticket);
  const record = tickets.get(key);

  // Delete immediately to prevent reuse.
  tickets.delete(key);

  if (!record || record.expiresAt <= Date.now()) {
    return null;
  }

  return record;
}