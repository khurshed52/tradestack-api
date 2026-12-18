import { WebSocket, WebSocketServer } from "ws";
import { z } from "zod";

import { AI_LIVE_CONFIG } from "./ai-live.config.js";

import {
  liveClientMessageSchema,
} from "./ai-live.schema.js";

import {
  createGeminiLiveSession,
} from "./ai-live.service.js";

import {
  consumeLiveTicket,
} from "./ai-live.ticket.js";

import {
  createSession,
  closeSession,
  touchSession,
  type AiLiveSession,
} from "./ai-live.session.js";

import type {
  LiveServerMessage,
} from "./ai-live.types.js";

// ======================================================
// GATEWAY LIMITS
// ======================================================

const MAX_CONNECTIONS = 100;
const MAX_MESSAGES_PER_SECOND = 60;
const MAX_BUFFERED_BYTES = 1024 * 1024;

const AUTH_TIMEOUT_MS = 5_000;
const SETUP_TIMEOUT_MS = 15_000;
const HEARTBEAT_INTERVAL_MS = 30_000;
const SESSION_CHECK_INTERVAL_MS = 5_000;

// ======================================================
// AUTHENTICATION SCHEMA
// ======================================================

const authMessageSchema = z.object({
  type: z.literal("auth"),
  ticket: z.string().regex(/^[a-f0-9]{64}$/),
});

// ======================================================
// EXPECTED PCM AUDIO SIZE
// ======================================================

const EXPECTED_AUDIO_BYTES =
  (AI_LIVE_CONFIG.audio.inputSampleRate *
    AI_LIVE_CONFIG.audio.chunkDurationMs) /
  1000 *
  AI_LIVE_CONFIG.audio.channels *
  (AI_LIVE_CONFIG.audio.bitDepth / 8);

// ======================================================
// CREATE WEBSOCKET SERVER
// ======================================================

export function attachAiLiveSocket() {
  const wss = new WebSocketServer({
    noServer: true,

    maxPayload:
      AI_LIVE_CONFIG.session.maxMessageBytes,

    perMessageDeflate: false,
  });

  const alive = new WeakSet<WebSocket>();

  // ====================================================
  // CLIENT CONNECTION
  // ====================================================

  wss.on("connection", (client) => {
    if (wss.clients.size > MAX_CONNECTIONS) {
      client.terminate();
      return;
    }

    let session: AiLiveSession | null = null;

    let authenticated = false;
    let disposed = false;

    let messageCount = 0;
    let rateWindowStartedAt = Date.now();

    let setupTimer: NodeJS.Timeout | undefined;

    alive.add(client);

    // ==================================================
    // SEND MESSAGE
    // ==================================================

    const send = (message: LiveServerMessage) => {
      if (
        disposed ||
        client.readyState !== WebSocket.OPEN
      ) {
        return;
      }

      if (
        client.bufferedAmount >
        MAX_BUFFERED_BYTES
      ) {
        client.terminate();
        return;
      }

      client.send(JSON.stringify(message));
    };

    // ==================================================
    // SEND ERROR
    // ==================================================

    const sendError = (
      code: string,
      message: string,
    ) => {
      send({
        type: "error",
        code,
        message,
      });
    };

    // ==================================================
    // AUTHENTICATION TIMEOUT
    // ==================================================

    const authTimer = setTimeout(() => {
      if (!authenticated) {
        disconnect(
          1008,
          "Authentication timeout",
        );
      }
    }, AUTH_TIMEOUT_MS);

    // ==================================================
    // SESSION LIFECYCLE
    // ==================================================

    const lifecycleTimer = setInterval(() => {
      if (!session || disposed) return;

      const now = Date.now();

      const expired =
        now - session.createdAt >=
        AI_LIVE_CONFIG.session.maxDurationMs;

      const idle =
        now - session.lastActivityAt >=
        AI_LIVE_CONFIG.session.idleTimeoutMs;

      if (expired || idle) {
        send({
          type: "session.closed",
        });

        disconnect(
          1000,
          expired
            ? "Session duration exceeded"
            : "Session idle timeout",
        );
      }
    }, SESSION_CHECK_INTERVAL_MS);

    // ==================================================
    // CLEANUP
    // ==================================================

    const cleanup = () => {
      if (disposed) return;

      disposed = true;

      clearTimeout(authTimer);
      clearTimeout(setupTimer);
      clearInterval(lifecycleTimer);

      if (session) {
        try {
          closeSession(session);
        } catch {
          console.error(
            "[AI Live] Session cleanup failed",
          );
        }

        session = null;
      }
    };

    const disconnect = (
      code: number,
      reason: string,
    ) => {
      cleanup();

      if (client.readyState === WebSocket.OPEN) {
        client.close(code, reason);
      }
    };

    // ==================================================
    // HEARTBEAT EVENTS
    // ==================================================

    client.on("pong", () => {
      alive.add(client);
    });

    client.on("error", () => {
      cleanup();
      client.terminate();
    });

    client.on("close", cleanup);

    // ==================================================
    // INCOMING MESSAGES
    // ==================================================

    client.on("message", async (raw, isBinary) => {
      if (
        disposed ||
        client.readyState !== WebSocket.OPEN
      ) {
        return;
      }

      try {
        // ==============================================
        // REJECT BINARY MESSAGES
        // ==============================================

        if (isBinary) {
          disconnect(1003, "Expected JSON");
          return;
        }

        // ==============================================
        // MESSAGE RATE LIMIT
        // ==============================================

        const now = Date.now();

        if (now - rateWindowStartedAt >= 1000) {
          messageCount = 0;
          rateWindowStartedAt = now;
        }

        messageCount++;

        if (
          messageCount >
          MAX_MESSAGES_PER_SECOND
        ) {
          disconnect(
            1008,
            "Message rate exceeded",
          );

          return;
        }

        // ==============================================
        // PARSE JSON
        // ==============================================

        let payload: unknown;

        try {
          payload = JSON.parse(raw.toString());
        } catch {
          disconnect(1007, "Invalid JSON");
          return;
        }

        // ==============================================
        // AUTHENTICATE FIRST MESSAGE
        // ==============================================

        if (!authenticated) {
          const parsed =
            authMessageSchema.safeParse(payload);

          if (!parsed.success) {
            disconnect(
              1008,
              "Authentication required",
            );

            return;
          }

          const identity = consumeLiveTicket(
            parsed.data.ticket,
          );

          if (!identity) {
            disconnect(1008, "Invalid ticket");
            return;
          }

          authenticated = true;

          clearTimeout(authTimer);

          // ============================================
          // CREATE USER SESSION
          // ============================================

          try {
            session = createSession(
              identity.userId,
            );
          } catch {
            sendError(
              "SESSION_LIMIT",
              "An active voice session already exists",
            );

            disconnect(
              1008,
              "Session limit reached",
            );

            return;
          }

          const currentSession = session;

          let setupComplete = false;

          // ============================================
          // GEMINI SETUP TIMEOUT
          // ============================================

          setupTimer = setTimeout(() => {
            sendError(
              "SETUP_TIMEOUT",
              "AI connection timed out",
            );

            disconnect(
              1011,
              "Gemini setup timeout",
            );
          }, SETUP_TIMEOUT_MS);

          // ============================================
          // MARK SESSION READY
          // ============================================

          const markReady = () => {
            if (
              disposed ||
              currentSession.closed ||
              currentSession.ready ||
              !setupComplete ||
              !currentSession.gemini
            ) {
              return;
            }

            clearTimeout(setupTimer);

            currentSession.ready = true;

            touchSession(currentSession);

            send({
              type: "session.ready",
              sessionId: currentSession.id,
            });
          };

          // ============================================
          // CONNECT TO GEMINI LIVE
          // ============================================

          const gemini =
            await createGeminiLiveSession({
              onReady: () => {
                setupComplete = true;
                markReady();
              },

              onAudio: (data) => {
                if (disposed) return;

                touchSession(currentSession);

                send({
                  type: "audio.chunk",
                  data,
                });
              },

              onTranscript: (role, text) => {
                send({
                  type: "transcript",
                  role,
                  text,
                });
              },

              onInterrupted: () => {
                send({
                  type: "response.interrupted",
                });
              },

              onCompleted: () => {
                send({
                  type: "response.completed",
                });
              },

              onError: () => {
                sendError(
                  "GEMINI_ERROR",
                  "AI connection failed",
                );

                disconnect(
                  1011,
                  "Gemini connection failed",
                );
              },

              onClose: () => {
                send({
                  type: "session.closed",
                });

                disconnect(
                  1000,
                  "Gemini session closed",
                );
              },
            });

          // ============================================
          // HANDLE DISCONNECT DURING ASYNC SETUP
          // ============================================

          if (
            disposed ||
            currentSession.closed
          ) {
            gemini.close();
            return;
          }

          currentSession.gemini = gemini;

          markReady();

          return;
        }

        // ==============================================
        // VALIDATE AUTHENTICATED MESSAGES
        // ==============================================

        const parsed =
          liveClientMessageSchema.safeParse(
            payload,
          );

        if (!parsed.success) {
          sendError(
            "INVALID_MESSAGE",
            "Invalid message format",
          );

          return;
        }

        const message = parsed.data;

        // ==============================================
        // STOP SESSION
        // ==============================================

        if (message.type === "session.stop") {
          send({
            type: "session.closed",
          });

          disconnect(
            1000,
            "Session stopped",
          );

          return;
        }

        // ==============================================
        // VERIFY SESSION READINESS
        // ==============================================

        if (
          !session?.ready ||
          !session.gemini
        ) {
          sendError(
            "NOT_READY",
            "AI session is not ready",
          );

          return;
        }

        // ==============================================
        // HANDLE MESSAGE TYPES
        // ==============================================

        switch (message.type) {
          // ============================================
          // AUDIO STREAMING
          // ============================================

          case "audio.chunk": {
            const audio = Buffer.from(
              message.data,
              "base64",
            );

            if (
              audio.length !==
              EXPECTED_AUDIO_BYTES
            ) {
              sendError(
                "INVALID_AUDIO",
                "Invalid PCM audio size",
              );

              return;
            }

            touchSession(session);

            session.gemini.sendRealtimeInput({
              audio: {
                data: message.data,

                mimeType:
                  AI_LIVE_CONFIG.audio.mimeType,
              },
            });

            break;
          }

          // ============================================
          // AUDIO STREAM ENDED
          // ============================================

          case "audio.end": {
            touchSession(session);

            session.gemini.sendRealtimeInput({
              audioStreamEnd: true,
            });

            break;
          }

          // ============================================
          // TEXT INPUT
          // ============================================

          case "text.message": {
            touchSession(session);

            session.gemini.sendRealtimeInput({
              text: message.text,
            });

            break;
          }

          // ============================================
          // VIDEO INPUT — FUTURE LESSON
          // ============================================

          case "video.frame": {
            sendError(
              "VIDEO_DISABLED",
              "Video is not enabled yet",
            );

            break;
          }

          // ============================================
          // DUPLICATE SESSION START
          // ============================================

          case "session.start": {
            sendError(
              "ALREADY_STARTED",
              "Session already started",
            );

            break;
          }
        }
      } catch {
        sendError(
          "SESSION_ERROR",
          "AI Live session failed",
        );

        disconnect(
          1011,
          "Internal session error",
        );
      }
    });
  });

  // ====================================================
  // HEARTBEAT
  // ====================================================

  const heartbeat = setInterval(() => {
    for (const client of wss.clients) {
      if (
        client.readyState !== WebSocket.OPEN ||
        !alive.has(client)
      ) {
        client.terminate();
        continue;
      }

      alive.delete(client);

      client.ping();
    }
  }, HEARTBEAT_INTERVAL_MS);

  heartbeat.unref();

  // ====================================================
  // SERVER CLEANUP
  // ====================================================

  wss.on("close", () => {
    clearInterval(heartbeat);
  });

  console.log(
    "AI Live WebSocket ready at /ws/ai-live",
  );

  return wss;
}