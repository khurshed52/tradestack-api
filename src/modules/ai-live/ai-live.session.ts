import { randomUUID } from "node:crypto";

import { AI_LIVE_CONFIG } from "./ai-live.config.js";
import type { GeminiLiveSession } from "./ai-live.service.js";

export interface AiLiveSession {
  id: string;
  userId: string;
  gemini: GeminiLiveSession | null;
  createdAt: number;
  lastActivityAt: number;
  ready: boolean;
  closed: boolean;
}

const sessions = new Map<string, AiLiveSession>();

export function createSession(
  userId: string,
): AiLiveSession {
  const existing = [...sessions.values()].filter(
    (session) =>
      session.userId === userId && !session.closed,
  );

  if (
    existing.length >=
    AI_LIVE_CONFIG.session.maxSessionsPerUser
  ) {
    throw new Error("Session limit reached");
  }

  const session: AiLiveSession = {
    id: randomUUID(),
    userId,
    gemini: null,
    createdAt: Date.now(),
    lastActivityAt: Date.now(),
    ready: false,
    closed: false,
  };

  sessions.set(session.id, session);

  return session;
}

export function getSession(sessionId: string) {
  return sessions.get(sessionId);
}

export function touchSession(session: AiLiveSession) {
  session.lastActivityAt = Date.now();
}

export function closeSession(session: AiLiveSession) {
  if (session.closed) return;

  session.closed = true;
  session.ready = false;

  sessions.delete(session.id);

  try {
    session.gemini?.close();
  } finally {
    session.gemini = null;
  }
}

export function closeAllSessions() {
  for (const session of sessions.values()) {
    try {
      closeSession(session);
    } catch {
      console.error("[AI Live] Session cleanup failed");
    }
  }
}

export function getActiveSessionCount() {
  return sessions.size;
}