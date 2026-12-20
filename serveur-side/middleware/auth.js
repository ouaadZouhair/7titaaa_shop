import jwt from "jsonwebtoken";
import { findUserById } from "../models/userModel.js";

export const requireAuth = async (req, _res, next) => {
  const header = req.headers.authorization || "";
  const token = header.startsWith("Bearer ") ? header.slice(7) : null;
  if (!token) {
    const err = new Error("Authentication required");
    err.status = 401;
    return next(err);
  }
  let payload;
  try {
    payload = jwt.verify(token, process.env.JWT_SECRET);
    if (!Number.isInteger(Number(payload.sub)) || Number(payload.sub) < 1) {
      throw new Error("Invalid user ID");
    }
  } catch {
    const err = new Error("Invalid or expired token");
    err.status = 401;
    return next(err);
  }
  try {
    // Use the current account role, including changes made after token issuance.
    const user = await findUserById(payload.sub);
    if (!user) {
      const err = new Error("Authentication required");
      err.status = 401;
      return next(err);
    }
    req.user = user;
    next();
  } catch (err) {
    next(err);
  }
};

export const requireRole = (...allowed) => (req, _res, next) => {
  if (!req.user || (req.user.role !== "super_admin" && !allowed.includes(req.user.role))) {
    const err = new Error("Forbidden");
    err.status = 403;
    return next(err);
  }
  next();
};
