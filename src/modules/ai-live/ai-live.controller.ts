import type { Request, Response } from "express";

import { createLiveTicket } from "./ai-live.ticket.js";

export function issueLiveTicket(
  req: Request,
  res: Response,
) {
  if (!req.user?.id) {
    return res.status(401).json({
      message: "Authentication required",
    });
  }

  try {
    const ticket = createLiveTicket(
      req.user.id,
      req.user.sessionId,
    );

    res.setHeader("Cache-Control", "no-store");

    return res.status(200).json({
      ticket,
      expiresIn: 30,
    });
  } catch {
    return res.status(503).json({
      message: "AI Live temporarily unavailable",
    });
  }
}