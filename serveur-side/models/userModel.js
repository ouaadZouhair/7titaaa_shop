import { query } from "../config/db.js";

export const ensureUsersTable = async (db = { query }) => {
  await db.query(`
    CREATE TABLE IF NOT EXISTS users (
      id SERIAL PRIMARY KEY,
      name VARCHAR(100) NOT NULL,
      email VARCHAR(190) NOT NULL UNIQUE,
      password VARCHAR(255) NOT NULL,
      role VARCHAR(20) NOT NULL DEFAULT 'user' CHECK (role IN ('user', 'admin', 'super_admin')),
      created_at TIMESTAMPTZ DEFAULT NOW()
    )
  `);

  // Backfill the role column on databases created before it existed.
  await db.query(
    `ALTER TABLE users ADD COLUMN IF NOT EXISTS role VARCHAR(20) NOT NULL DEFAULT 'user'`
  );
};

export const findUserByEmail = async (email) => {
  const { rows } = await query(
    "SELECT id, name, email, password, role, created_at FROM users WHERE email = ? LIMIT 1",
    [email]
  );
  return rows[0] || null;
};

export const findUserById = async (id) => {
  const { rows } = await query(
    "SELECT id, name, email, role, created_at FROM users WHERE id = ? LIMIT 1",
    [id]
  );
  return rows[0] || null;
};

export const createUser = async ({ name, email, passwordHash, role = "user" }) => {
  const { rows } = await query(
    "INSERT INTO users (name, email, password, role) VALUES (?, ?, ?, ?) RETURNING id",
    [name, email, passwordHash, role]
  );
  return { id: rows[0].id, name, email, role };
};

export const findUserByEmailExcludingId = async (email, id) => {
  const { rows } = await query(
    "SELECT id FROM users WHERE LOWER(email) = LOWER(?) AND id <> ? LIMIT 1",
    [email, id]
  );
  return rows[0] || null;
};

export const updateUserProfile = async (id, { name, email }) => {
  await query("UPDATE users SET name = ?, email = ? WHERE id = ?", [name, email, id]);
  return findUserById(id);
};

export const getUserPasswordHash = async (id) => {
  const { rows } = await query("SELECT password FROM users WHERE id = ? LIMIT 1", [id]);
  return rows[0]?.password || null;
};

export const updateUserPassword = async (id, passwordHash) => {
  const result = await query("UPDATE users SET password = ? WHERE id = ?", [passwordHash, id]);
  return result.rowCount > 0;
};

export const listUsers = async ({ search = "", role = "", limit = 20, offset = 0 } = {}) => {
  const conditions = [];
  const params = [];
  if (search) {
    conditions.push("(name ILIKE ? OR email ILIKE ?)");
    params.push(`%${search}%`, `%${search}%`);
  }
  if (role) {
    conditions.push("role = ?");
    params.push(role);
  }
  const where = conditions.length ? `WHERE ${conditions.join(" AND ")}` : "";
  const { rows } = await query(
    `SELECT id, name, email, role, created_at FROM users ${where}
     ORDER BY created_at DESC, id DESC LIMIT ? OFFSET ?`,
    [...params, limit, offset]
  );
  const { rows: counts } = await query(`SELECT COUNT(*) AS total FROM users ${where}`, params);
  return { users: rows, total: Number(counts[0].total) };
};

export const updateManagedUser = async (id, { name, email, role }) => {
  const { rows } = await query(
    `UPDATE users SET name = ?, email = ?, role = ? WHERE id = ?
     RETURNING id, name, email, role, created_at`,
    [name, email, role, id]
  );
  return rows[0] || null;
};
