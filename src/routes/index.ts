
import { Router } from "express";

import customerRouter from "../modules/customer/customer.route.js";
import cryptoRouter from "../modules/market/crypto.route.js";
import paymentRouter from "../modules/payment/payment.route.js";
import authRoute from "../modules/auth/auth.route.js";
import profileRoute from "../modules/profile/profile.route.js";
import kycRoute from "../modules/kyc/kyc.route.js";
import adminRouter from "../modules/kyc/adminKyc.route.js";
import miscRoute from "../modules/misc/misc.route.js";
import accountRouter from "../modules/account/account.route.js";
import fundsRouter from "../modules/funds/funds.route.js";
import reportsRouter from "../modules/reports/reports.routes.js";
import aiRouter from "../modules/ai/ai.route.js";
import notificationRouter from "../modules/notification/notification.route.js";
import aiLiveRouter from "../modules/ai-live/ai-live.route.js";
// NEW: PDF document management routes
import knowledgeAdminRoutes from "../modules/ai/pdf/knowledge-admin.routes.js";

import { authenticate } from "../middleware/authenticate.js";
import { apiRateLimiter } from "../middleware/rateLimiter.js";

const routes = Router();

// ==========================
// GENERAL RATE LIMIT
// ==========================

routes.use(apiRateLimiter);

// ==========================
// PUBLIC APIs
// ==========================

routes.use("/auth", authRoute);
routes.use("/misc", miscRoute);

// ==========================
// EVERYTHING BELOW REQUIRES LOGIN
// ==========================

routes.use(authenticate);

// ==========================
// PROTECTED APIs
// ==========================

routes.use("/customer", customerRouter);
routes.use("/crypto", cryptoRouter);
routes.use("/payment", paymentRouter);
routes.use("/profile", profileRoute);
routes.use("/kyc", kycRoute);
routes.use("/admin", adminRouter);
routes.use("/accounts", accountRouter);
routes.use("/funds", fundsRouter);
routes.use("/reports", reportsRouter);
routes.use("/notifications", notificationRouter);
routes.use("/ai", aiRouter);
routes.use("/ai-live", aiLiveRouter);
// ==========================
// ADMIN PDF KNOWLEDGE MANAGEMENT
// ==========================

routes.use("/admin/knowledge", knowledgeAdminRoutes);

export default routes;
