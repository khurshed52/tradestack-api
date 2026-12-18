import { GoogleGenAI, Modality } from "@google/genai";
import { AI_LIVE_CONFIG } from "./ai-live.config.js";

interface LiveSessionCallbacks {
  onReady: () => void;
  onAudio: (data: string) => void;
  onTranscript: (
    role: "user" | "assistant",
    text: string
  ) => void;
  onInterrupted: () => void;
  onCompleted: () => void;
  onError: (message: string) => void;
  onClose: () => void;
}

export async function createGeminiLiveSession(
  callbacks: LiveSessionCallbacks
) {
  const apiKey = process.env.GEMINI_API_KEY;
  const model = AI_LIVE_CONFIG.model;

  if (!apiKey || !model) {
    throw new Error("Gemini Live configuration missing");
  }

  const ai = new GoogleGenAI({ apiKey });

  return ai.live.connect({
    model,

    config: {
      responseModalities: [Modality.AUDIO],

      inputAudioTranscription: {},
      outputAudioTranscription: {},

      systemInstruction: `
        You are TradePro's AI voice assistant.
        Keep responses concise and conversational.
        Never invent account or market information.
        Never request passwords, OTPs or card details.
        Do not execute financial transactions.
      `,
    },

    callbacks: {
      onopen: () => {
        console.log("[AI Live] Connection opened");
      },

      onmessage: (message) => {
        if (message.setupComplete) {
          callbacks.onReady();
        }

        const content = message.serverContent;

        if (!content) return;

        if (content.interrupted) {
          callbacks.onInterrupted();
        }

        if (content.inputTranscription?.text) {
          callbacks.onTranscript(
            "user",
            content.inputTranscription.text
          );
        }

        if (content.outputTranscription?.text) {
          callbacks.onTranscript(
            "assistant",
            content.outputTranscription.text
          );
        }

        for (const part of content.modelTurn?.parts ?? []) {
          if (
            !content.interrupted &&
            part.inlineData?.data &&
            part.inlineData.mimeType?.startsWith("audio/")
          ) {
            callbacks.onAudio(part.inlineData.data);
          }
        }

        if (content.turnComplete) {
          callbacks.onCompleted();
        }
      },

      onerror: () => {
        callbacks.onError("Gemini Live connection failed");
      },

      onclose: () => {
        callbacks.onClose();
      },
    },
  });
}

export type GeminiLiveSession = Awaited<
  ReturnType<typeof createGeminiLiveSession>
>;