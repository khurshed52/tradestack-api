import { Router } from "express";
import { authenticate } from "../../middleware/authenticate.js";
import { getMyProfile, updateMyProfile } from "./profile.controller.js";

const router = Router();

router.get("/", authenticate, getMyProfile);
router.patch("/", authenticate, updateMyProfile);
export default router;