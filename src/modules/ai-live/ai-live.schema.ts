import { z } from "zod";

export const liveClientMessageSchema =
  z.discriminatedUnion("type", [
    z.object({
      type: z.literal("session.start"),
    }),

    z.object({
      type: z.literal("audio.chunk"),
      data: z.base64().min(4).max(16384),
    }),

    z.object({
      type: z.literal("audio.end"),
    }),

    z.object({
      type: z.literal("video.frame"),
      data: z.base64().min(4).max(500000),
    }),

    z.object({
      type: z.literal("text.message"),
      text: z.string().trim().min(1).max(4000),
    }),

    z.object({
      type: z.literal("session.stop"),
    }),
  ]);