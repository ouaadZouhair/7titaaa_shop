import bcrypt from "bcryptjs";
import {
  listUsers,
  findUserById,
  findUserByEmailExcludingId,
  updateManagedUser,
  updateUserPassword,
} from "../models/userModel.js";

const roles = new Set(["user", "admin", "super_admin"]);
const fail = (status, message) => Object.assign(new Error(message), { status });

const targetUser = async (req) => {
  if (!/^[1-9]\d*$/.test(req.params.id) || Number(req.params.id) > 2147483647) {
    throw fail(400, "Invalid user ID");
  }
  const user = await findUserById(req.params.id);
  if (!user) throw fail(404, "User not found");
  if (user.role === "super_admin" && req.user.role !== "super_admin") {
    throw fail(403, "Only super admins can manage super admin accounts");
  }
  return user;
};

export const list = async (req, res, next) => {
  try {
    const { q = "", role = "", limit = "20", offset = "0" } = req.query;
    if (typeof q !== "string" || q.length > 190 || (role !== "" && !roles.has(role))) {
      throw fail(400, "Invalid search or role filter");
    }
    if (typeof limit !== "string" || !/^[1-9]\d*$/.test(limit) ||
        typeof offset !== "string" || !/^\d+$/.test(offset) ||
        !Number.isSafeInteger(Number(limit)) || !Number.isSafeInteger(Number(offset))) {
      throw fail(400, "Invalid pagination");
    }
    const pageSize = Math.min(Number(limit), 100);
    const result = await listUsers({ search: q.trim(), role, limit: pageSize, offset: Number(offset) });
    res.json({ ...result, limit: pageSize, offset: Number(offset) });
  } catch (err) {
    next(err);
  }
};

export const update = async (req, res, next) => {
  try {
    const target = await targetUser(req);
    const { name, email, role = target.role } = req.body || {};
    if (typeof name !== "string" || !name.trim() || name.trim().length > 100) {
      throw fail(400, "Name must contain 1 to 100 characters");
    }
    if (typeof email !== "string" || email.trim().length > 190 ||
        !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
      throw fail(400, "A valid email address is required");
    }
    if (!roles.has(role)) throw fail(400, "Invalid role");
    if (role === "super_admin" && req.user.role !== "super_admin") {
      throw fail(403, "Only super admins can assign the super admin role");
    }
    if (String(target.id) === String(req.user.id) && role !== target.role) {
      throw fail(400, "You cannot change your own role");
    }
    const normalizedEmail = email.trim().toLowerCase();
    if (await findUserByEmailExcludingId(normalizedEmail, target.id)) {
      throw fail(409, "Email is already in use");
    }
    const user = await updateManagedUser(target.id, { name: name.trim(), email: normalizedEmail, role });
    if (!user) throw fail(404, "User not found");
    res.json({ user });
  } catch (err) {
    next(err.code === "23505" ? fail(409, "Email is already in use") : err);
  }
};

export const changePassword = async (req, res, next) => {
  try {
    const target = await targetUser(req);
    const { newPassword } = req.body || {};
    if (typeof newPassword !== "string" || newPassword.length < 6) {
      throw fail(400, "New password must be at least 6 characters");
    }
    if (Buffer.byteLength(newPassword, "utf8") > 72) {
      throw fail(400, "New password must be no longer than 72 UTF-8 bytes");
    }
    const hash = await bcrypt.hash(newPassword, 10);
    if (!await updateUserPassword(target.id, hash)) throw fail(404, "User not found");
    res.json({ success: true });
  } catch (err) {
    next(err);
  }
};
