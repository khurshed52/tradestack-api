export const AI_LIVE_CONFIG = {
  model: process.env.GEMINI_LIVE_MODEL,

  audio: {
    inputSampleRate: 16000,
    outputSampleRate: 24000,
    channels: 1,
    bitDepth: 16,
    mimeType: "audio/pcm;rate=16000",
    chunkDurationMs: 40,
  },

  video: {
    mimeType: "image/jpeg",
    framesPerSecond: 1,
    maxWidth: 768,
    maxHeight: 768,
  },

  session: {
    maxDurationMs: 10 * 60 * 1000,
    idleTimeoutMs: 60 * 1000,
    maxSessionsPerUser: 1,
    maxMessageBytes: 512 * 1024,
  },
} as const;