import 'dotenv/config';

import { createServer } from 'node:http';

import { app } from './app.js';
import { connectRedis, disconnectRedis } from './config/redis.js';

import {
  attachCryptoSocket,
} from './modules/market/crypto.socket.js';

import {
  attachMt5Socket,
} from './modules/market/mt5.socket.js';

import {
  startTwelveDataStream,
} from './modules/market/twelveDataStream.service.js';

import {
  attachAiLiveSocket,
} from './modules/ai-live/ai-live.gateway.js';

import {
  closeAllSessions,
} from './modules/ai-live/ai-live.session.js';


// ======================================================
// SERVER CONFIGURATION
// ======================================================

const port = Number(
  process.env.PORT ?? 3001,
);

let shuttingDown = false;


// ======================================================
// CREATE HTTP SERVER
// ======================================================

const server = createServer(app);


// ======================================================
// CREATE WEBSOCKET SERVERS
// ======================================================

const cryptoWss =
  attachCryptoSocket(server);

const mt5Wss =
  attachMt5Socket(server);

const aiLiveWss =
  attachAiLiveSocket();


// ======================================================
// AI LIVE ALLOWED ORIGINS
// ======================================================

const aiLiveAllowedOrigins = new Set(
  (
    process.env.AI_LIVE_ALLOWED_ORIGINS ??
    process.env.FRONTEND_URL ??
    ""
  )
    .split(",")
    .map((origin) => origin.trim())
    .filter(Boolean),
);


// ======================================================
// ONE WEBSOCKET UPGRADE ROUTER
// ======================================================
//
// This is the ONLY place that decides which
// WebSocket server receives the connection.
//
// /ws/crypto  → cryptoSocket
// /ws/mt5     → mt5Socket
// /ws/ai-live → aiLiveSocket
//
// ======================================================

server.on(
  'upgrade',
  (request, socket, head) => {
    // Reject new connections during shutdown.
    if (shuttingDown) {
      socket.destroy();
      return;
    }

    let url: URL;

    try {
      url = new URL(
        request.url ?? '/',
        'http://localhost',
      );
    } catch {
      socket.destroy();
      return;
    }


    // --------------------------------------------------
    // CRYPTO WEBSOCKET
    // --------------------------------------------------

    if (url.pathname === '/ws/crypto') {
      cryptoWss.handleUpgrade(
        request,
        socket,
        head,
        (webSocket) => {
          cryptoWss.emit(
            'connection',
            webSocket,
            request,
          );
        },
      );

      return;
    }


    // --------------------------------------------------
    // MT5 WEBSOCKET
    // --------------------------------------------------

    if (url.pathname === '/ws/mt5') {
      mt5Wss.handleUpgrade(
        request,
        socket,
        head,
        (webSocket) => {
          mt5Wss.emit(
            'connection',
            webSocket,
            request,
          );
        },
      );

      return;
    }


    // --------------------------------------------------
    // AI LIVE WEBSOCKET
    // --------------------------------------------------

    if (url.pathname === '/ws/ai-live') {
      const origin = request.headers.origin;

      // Validate the frontend origin before upgrading.
      if (
        !origin ||
        !aiLiveAllowedOrigins.has(origin)
      ) {
        socket.end(
          'HTTP/1.1 403 Forbidden\r\n' +
          'Connection: close\r\n\r\n',
        );

        return;
      }

      aiLiveWss.handleUpgrade(
        request,
        socket,
        head,
        (webSocket) => {
          aiLiveWss.emit(
            'connection',
            webSocket,
            request,
          );
        },
      );

      return;
    }


    // --------------------------------------------------
    // UNKNOWN WEBSOCKET PATH
    // --------------------------------------------------

    console.warn(
      `Rejected unknown WebSocket path: ${url.pathname}`,
    );

    socket.destroy();
  },
);


// ======================================================
// SERVER ERROR
// ======================================================

server.on('error', (error) => {
  console.error(
    `Failed to start server on port ${port}:`,
    error.message,
  );

  process.exit(1);
});


// ======================================================
// TWELVE DATA
// ======================================================

let stopTwelveData:
  (() => Promise<void>) | undefined;


// ======================================================
// BULLMQ EMAIL BACKGROUND PROCESSING
// ======================================================
//
// Optional, controlled by ENABLE_EMAIL_WORKER.
//
// Uses existing queue, worker and dispatcher.
// Does not import email.runner.ts because that file
// already manages its own startup/shutdown signals.
//
// ======================================================

const EMAIL_DISPATCH_INTERVAL_MS = 10_000;

let stopEmailProcessing:
  (() => Promise<void>) | undefined;

let emailStartup:
  Promise<void> | undefined;

const startEmailProcessing = (): void => {
  if (
    process.env.ENABLE_EMAIL_WORKER !== 'true'
  ) {
    console.log('BullMQ email worker disabled');
    return;
  }

  if (emailStartup) {
    return;
  }

  emailStartup = (async () => {
    const [
      { emailWorker },
      { dispatchPendingEmailEvents },
      { emailQueue },
    ] = await Promise.all([
      import('./jobs/workers/email.worker.js'),
      import('./jobs/services/emailOutbox.dispatcher.js'),
      import('./jobs/queues/email.queue.js'),
    ]);

    let dispatching = false;
    let dispatchPromise: Promise<void> | undefined;
    let stopping = false;

    const dispatch = (): void => {
      if (dispatching || stopping) {
        return;
      }

      dispatching = true;

      dispatchPromise = (async () => {
        try {
          await dispatchPendingEmailEvents();
        } catch (error) {
          console.error(
            '[Email Runner] Dispatch failed:',
            error,
          );
        } finally {
          dispatching = false;
        }
      })();
    };

    // Worker uses autorun: false, so start explicitly.
    const workerRun = emailWorker.run();

    void workerRun.catch((error) => {
      console.error(
        '[Email Runner] Worker failed:',
        error,
      );
    });

    // Dispatch immediately and every 10 seconds.
    dispatch();

    const timer = setInterval(
      dispatch,
      EMAIL_DISPATCH_INTERVAL_MS,
    );

    let stopPromise: Promise<void> | undefined;

    stopEmailProcessing = () => {
      if (stopPromise) {
        return stopPromise;
      }

      stopping = true;
      clearInterval(timer);

      stopPromise = (async () => {
        try {
          await dispatchPromise;
        } finally {
          try {
            await emailWorker.close();
          } finally {
            await emailQueue.close();
          }
        }

        await workerRun;

        console.log(
          '[Email Runner] Stopped',
        );
      })();

      return stopPromise;
    };

    console.log(
      '[Email Runner] Started inside Express',
    );

    if (shuttingDown) {
      await stopEmailProcessing();
    }
  })().catch((error) => {
    console.error(
      '[Email Runner] Startup failed:',
      error,
    );
  });
};


// ======================================================
// BULLMQ FILE CLEANUP BACKGROUND PROCESSING
// ======================================================

let fileCleanupStartup:
  Promise<void> | undefined;

let stopFileCleanup:
  (() => Promise<void>) | undefined;

const startFileCleanup = (): void => {
  if (
    process.env.ENABLE_FILE_CLEANUP_WORKER !== "true"
  ) {
    console.log("BullMQ file cleanup worker disabled");
    return;
  }

  if (fileCleanupStartup || shuttingDown) {
    return;
  }

  fileCleanupStartup = (async () => {
    const {
      startFileCleanupProcessing,
      stopFileCleanupProcessing,
    } = await import(
      "./jobs/file-cleanup.lifecycle.js"
    );

    stopFileCleanup = stopFileCleanupProcessing;

    if (shuttingDown) {
      await stopFileCleanup();
      return;
    }

    try {
      await startFileCleanupProcessing();
    } catch (error) {
      await stopFileCleanup().catch((cleanupError) => {
        console.error(
          "[File Cleanup] Resource cleanup failed:",
          cleanupError,
        );
      });

      throw error;
    }
  })().catch((error) => {
    console.error(
      "[File Cleanup] Startup failed:",
      error,
    );
  });
};


// ======================================================
// SHUTDOWN
// ======================================================

const shutdown = () => {
  if (shuttingDown) {
    return;
  }

  shuttingDown = true;

  console.log('Shutting down server...');


  // --------------------------------------------------
  // CLOSE AI LIVE CONNECTIONS
  // --------------------------------------------------

  for (const client of aiLiveWss.clients) {
    client.terminate();
  }

  // Close all upstream Gemini Live sessions.
  closeAllSessions();

  // Close WebSocket server and heartbeat.
  aiLiveWss.close();

  console.log('[AI Live] Shutdown initiated');


  // --------------------------------------------------
  // SHUTDOWN REMAINING SERVICES
  // --------------------------------------------------

  void (async () => {

    // Stop Twelve Data market streaming.
    try {
      await stopTwelveData?.();
    } catch (error) {
      console.error(
        'Twelve Data shutdown failed:',
        error,
      );
    }


    // ------------------------------------------------
    // STOP BULLMQ
    // ------------------------------------------------

    try {
      if (stopFileCleanup) {
        await stopFileCleanup();
      }

      await fileCleanupStartup;

      await stopFileCleanup?.();
    } catch (error) {
      console.error(
        "File cleanup shutdown failed:",
        error,
      );
    }

    // Stop BullMQ before disconnecting other services.
    try {
      await emailStartup;
      await stopEmailProcessing?.();
    } catch (error) {
      console.error(
        'BullMQ shutdown failed:',
        error,
      );
    }


    // ------------------------------------------------
    // DISCONNECT REDIS
    // ------------------------------------------------

    try {
      await disconnectRedis();
      console.log('Redis disconnected');
    } catch (error) {
      console.error(
        'Redis shutdown failed:',
        error,
      );
    }


    // ------------------------------------------------
    // CLOSE CRYPTO WEBSOCKET
    // ------------------------------------------------

    for (const client of cryptoWss.clients) {
      client.terminate();
    }

    cryptoWss.close();


    // ------------------------------------------------
    // CLOSE MT5 WEBSOCKET
    // ------------------------------------------------

    for (const client of mt5Wss.clients) {
      client.terminate();
    }

    mt5Wss.close();


    // ------------------------------------------------
    // CLOSE HTTP SERVER
    // ------------------------------------------------

    server.close(() => {
      console.log('HTTP server closed');
      process.exit(0);
    });
  })();
};


// ======================================================
// PROCESS SIGNALS
// ======================================================

process.once(
  'SIGINT',
  shutdown,
);

process.once(
  'SIGTERM',
  shutdown,
);

process.once(
  'SIGUSR2',
  shutdown,
);


// ======================================================
// START SERVER
// ======================================================

server.listen(
  port,
  () => {
    console.log(
      `Server listening on http://localhost:${port}`,
    );

    // Redis is optional: connection failure must not
    // prevent existing APIs from starting.
    void connectRedis();

      // Optional BullMQ background email processing.
    startEmailProcessing();

    // Optional BullMQ background file cleanup.
    startFileCleanup();


    // ------------------------------------------------
    // WEBSOCKET STARTUP LOGS
    // ------------------------------------------------

    console.log(
      `Crypto WebSocket: ws://localhost:${port}/ws/crypto`,
    );

    console.log(
      `MT5 WebSocket: ws://localhost:${port}/ws/mt5`,
    );

    console.log(
      `AI Live WebSocket: ws://localhost:${port}/ws/ai-live`,
    );


    // ------------------------------------------------
    // TWELVE DATA MARKET STREAMING
    // ------------------------------------------------

    if (
      process.env.ENABLE_MARKET_PRICE_UPDATES !== 'true'
    ) {
      console.log(
        'Automatic market price updates disabled',
      );

      return;
    }

    void startTwelveDataStream()
      .then((stop) => {
        stopTwelveData = stop;

        if (shuttingDown) {
          void stop();
        }
      })
      .catch((error) => {
        console.error(
          'Unable to start Twelve Data stream',
          error,
        );
      });
  },
);