export type LiveSessionStatus =
  | "connecting"
  | "ready"
  | "listening"
  | "speaking"
  | "closed"
  | "error";

export type LiveClientMessage =
  | {
      type: "session.start";
    }
  | {
      type: "audio.chunk";
      data: string;
    }
  | {
      type: "audio.end";
    }
  | {
      type: "video.frame";
      data: string;
    }
  | {
      type: "text.message";
      text: string;
    }
  | {
      type: "session.stop";
    };

export type LiveServerMessage =
  | {
      type: "session.ready";
      sessionId: string;
    }
  | {
      type: "audio.chunk";
      data: string;
    }
  | {
      type: "transcript";
      role: "user" | "assistant";
      text: string;
    }
  | {
      type: "response.interrupted";
    }
  | {
      type: "response.completed";
    }
  | {
      type: "session.closed";
    }
  | {
      type: "error";
      code: string;
      message: string;
    };