import { Router } from "express";
import { list, update, changePassword } from "../controllers/userController.js";
import { requireAuth, requireRole } from "../middleware/auth.js";

const router = Router();

router.use(requireAuth, requireRole("admin"));
router.get("/", list);
router.put("/:id", update);
router.put("/:id/password", changePassword);

export default router;
