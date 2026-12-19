
import { Router } from "express";

import { getIpInfo } from "./misc.controller.js";
import { authenticate } from "../../middleware/authenticate.js";
import { upload } from "../../middleware/upload.middleware.js";
import { fileUpload } from "../../controllers/miscellaneous.controller.js";

const miscRouter = Router();

// ==========================
// PUBLIC APIs
// ==========================

miscRouter.get("/ip-info", getIpInfo);

// ==========================
// PROTECTED APIs
// ==========================

miscRouter.post(
  "/fileUpload",
  authenticate,
  upload.single("file"),
  fileUpload
);

export default miscRouter;
