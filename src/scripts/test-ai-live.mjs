import WebSocket from "ws";
import { writeFileSync } from "node:fs";

const ticket = process.env.AI_LIVE_TEST_TICKET;

if (!ticket) {
  throw new Error("AI_LIVE_TEST_TICKET is required");
}

const audioChunks = [];

const ws = new WebSocket(
  "ws://localhost:3001/ws/ai-live",
  {
    origin: "http://localhost:3000",
  }
);

const timeout = setTimeout(() => {
  console.error("Test timed out");
  process.exitCode = 1;
  ws.terminate();
}, 60_000);

ws.on("open", () => {
  console.log("[WS] Connected");

  ws.send(
    JSON.stringify({
      type: "auth",
      ticket,
    })
  );
});

ws.on("message", (raw) => {
  const message = JSON.parse(raw.toString());

  switch (message.type) {
    case "session.ready": {
      console.log(
        "[SESSION] Ready:",
        message.sessionId
      );

      ws.send(
        JSON.stringify({
          type: "text.message",
          text: "Explain the difference between balance and equity in two sentences.",
        })
      );

      break;
    }

    case "transcript": {
      console.log(
        `[${message.role}]`,
        message.text
      );

      break;
    }

    case "audio.chunk": {
      const audio = Buffer.from(
        message.data,
        "base64"
      );

      audioChunks.push(audio);

      console.log(
        "[AUDIO] Received:",
        audio.length,
        "bytes"
      );

      break;
    }

    case "response.completed": {
      const audio = Buffer.concat(audioChunks);

      console.log("[RESPONSE] Completed");
      console.log("[AUDIO] Total bytes:", audio.length);

      if (audio.length === 0) {
        console.error("No audio received");
        process.exitCode = 1;
      } else {
        writeFileSync("ai-live-output.pcm", audio);

        console.log(
          "[AUDIO] Saved to ai-live-output.pcm"
        );
      }

      ws.send(
        JSON.stringify({
          type: "session.stop",
        })
      );

      break;
    }

    case "session.closed": {
      console.log("[SESSION] Closed");
      ws.close();
      break;
    }

    case "error": {
      console.error(
        "[ERROR]",
        message.code,
        message.message
      );

      process.exitCode = 1;
      ws.close();
      break;
    }

    default:
      console.log("[MESSAGE]", message.type);
  }
});

ws.on("error", (error) => {
  console.error("[WS ERROR]", error.message);
  process.exitCode = 1;
});

ws.on("close", (code, reason) => {
  clearTimeout(timeout);

  console.log(
    "[WS] Disconnected:",
    code,
    reason.toString()
  );

  if (audioChunks.length === 0) {
    process.exitCode = 1;
  }
});