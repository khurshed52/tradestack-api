import { Router } from "express";
import rateLimit from "express-rate-limit";

import { issueLiveTicket } from "./ai-live.controller.js";

const router = Router();

const ticketLimiter = rateLimit({
  windowMs: 60_000,
  limit: 10,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => req.user!.id,
});

router.post(
  "/ticket",
  ticketLimiter,
  issueLiveTicket,
);

export default router;