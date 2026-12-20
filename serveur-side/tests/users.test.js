import assert from "node:assert/strict";
import { after, before, beforeEach, describe, it } from "node:test";
import express from "express";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import { PGlite } from "@electric-sql/pglite";
import { pool } from "../config/db.js";
import { ensureUsersTable } from "../models/userModel.js";
import usersRouter from "../routes/users.js";
import authRouter from "../routes/auth.js";

// All queries go to an isolated PostgreSQL engine, never the configured database.
const db = new PGlite();
const originalQuery = pool.query;
const originalSecret = process.env.JWT_SECRET;
pool.query = (sql, params) => db.query(sql, params);
process.env.JWT_SECRET = "users-management-integration-test-secret";

let server;
let baseUrl;
let originalHash;
const actorToken = (id, role = "user") => jwt.sign(
  { sub: id, email: `account-${id}@example.com`, role },
  process.env.JWT_SECRET,
  { expiresIn: "1h" }
);

const request = async (path, { id = 1, token, method = "GET", body } = {}) => {
  const headers = { "Content-Type": "application/json" };
  if (id !== null || token) headers.Authorization = `Bearer ${token || actorToken(id)}`;
  const response = await fetch(`${baseUrl}${path}`, {
    method,
    headers,
    ...(body !== undefined && { body: JSON.stringify(body) }),
  });
  return { status: response.status, data: await response.json() };
};

before(async () => {
  await ensureUsersTable(db);
  originalHash = await bcrypt.hash("original-password", 10);
  const app = express();
  app.use(express.json());
  app.use("/users", usersRouter);
  app.use("/auth", authRouter);
  app.use((err, _req, res, _next) => res.status(err.status || 500).json({ message: err.message }));
  server = app.listen(0, "127.0.0.1");
  await new Promise(resolve => server.once("listening", resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

beforeEach(async () => {
  await db.exec("TRUNCATE users RESTART IDENTITY");
  for (const [name, email, role] of [
    ["Admin", "admin@example.com", "admin"],
    ["Customer", "customer@example.com", "user"],
    ["Super Admin", "super@example.com", "super_admin"],
    ["Other Admin", "other@example.com", "admin"],
  ]) {
    await db.query("INSERT INTO users (name, email, password, role) VALUES ($1, $2, $3, $4)", [name, email, originalHash, role]);
  }
});

after(async () => {
  if (server) {
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
  }
  pool.query = originalQuery;
  if (originalSecret === undefined) delete process.env.JWT_SECRET;
  else process.env.JWT_SECRET = originalSecret;
  await db.close();
  await pool.end();
});

describe("User management authorization", () => {
  it("requires a valid session and an admin role for every operation", async () => {
    for (const options of [
      { id: null },
      { id: null, token: "invalid-token" },
      { id: 999 },
    ]) {
      assert.equal((await request("/users", options)).status, 401);
    }
    for (const [path, method, body] of [
      ["/users", "GET"],
      ["/users/1", "PUT", { name: "Changed", email: "new@example.com", role: "admin" }],
      ["/users/1/password", "PUT", { newPassword: "replacement-password" }],
    ]) {
      assert.equal((await request(path, { id: 2, method, body })).status, 403);
    }
  });

  it("uses the current database role instead of a stale JWT role", async () => {
    const token = actorToken(1, "super_admin");
    await db.query("UPDATE users SET role = 'user' WHERE id = 1");
    assert.equal((await request("/users", { token })).status, 403);
    await db.query("UPDATE users SET role = 'admin' WHERE id = 1");
    assert.equal((await request("/users", { token })).status, 200);
  });

  it("prevents admins from editing or resetting a super admin", async () => {
    assert.equal((await request("/users/3", { method: "PUT", body: { name: "Changed", email: "changed@example.com", role: "admin" } })).status, 403);
    assert.equal((await request("/users/3/password", { method: "PUT", body: { newPassword: "replacement-password" } })).status, 403);
    assert.equal((await db.query("SELECT password FROM users WHERE id = 3")).rows[0].password, originalHash);
  });

  it("prevents assigning super admin or changing one's own role", async () => {
    assert.equal((await request("/users/2", { method: "PUT", body: { name: "Customer", email: "customer@example.com", role: "super_admin" } })).status, 403);
    assert.equal((await request("/users/1", { method: "PUT", body: { name: "Admin", email: "admin@example.com", role: "user" } })).status, 400);
    assert.equal((await request("/users/3", { id: 3, method: "PUT", body: { name: "Super", email: "super@example.com", role: "admin" } })).status, 400);
  });

  it("allows super admins to manage privileged accounts", async () => {
    const response = await request("/users/4", { id: 3, method: "PUT", body: { name: "New Super", email: "other@example.com", role: "super_admin" } });
    assert.equal(response.status, 200);
    assert.equal(response.data.user.role, "super_admin");
    assert.equal((await request("/users/4/password", { id: 3, method: "PUT", body: { newPassword: "replacement-password" } })).status, 200);
  });
});

describe("User listing and editing", () => {
  it("paginates, searches, and filters without returning password hashes", async () => {
    const response = await request("/users?limit=2&offset=1");
    assert.equal(response.status, 200);
    assert.equal(response.data.total, 4);
    assert.deepEqual(response.data.users.map(user => user.id), [3, 2]);
    for (const user of response.data.users) {
      assert.deepEqual(Object.keys(user).sort(), ["created_at", "email", "id", "name", "role"]);
    }
    const search = await request("/users?q=CUSTOMER&role=user");
    assert.equal(search.data.total, 1);
    assert.equal(search.data.users[0].email, "customer@example.com");
    assert.equal((await request("/users?limit=1000")).data.limit, 100);
    assert.equal((await request("/users?q=%27%20OR%201%3D1--")).data.total, 0);
  });

  it("updates details and role while preserving the password", async () => {
    const response = await request("/users/2", { method: "PUT", body: { name: "  Updated Customer  ", email: "  UPDATED@EXAMPLE.COM  ", role: "admin", password: "ignored" } });
    assert.equal(response.status, 200);
    assert.equal(response.data.user.name, "Updated Customer");
    assert.equal(response.data.user.email, "updated@example.com");
    assert.equal(response.data.user.role, "admin");
    assert.equal("password" in response.data.user, false);
    assert.equal((await db.query("SELECT password FROM users WHERE id = 2")).rows[0].password, originalHash);
    assert.equal((await request("/users", { id: 2 })).status, 200);
  });

  it("rejects duplicate emails without changing the target", async () => {
    const response = await request("/users/2", { method: "PUT", body: { name: "Changed", email: "ADMIN@example.com", role: "user" } });
    assert.equal(response.status, 409);
    assert.equal((await db.query("SELECT name FROM users WHERE id = 2")).rows[0].name, "Customer");
  });

  it("validates input and missing users", async () => {
    for (const suffix of ["?role=owner", "?limit=0", "?offset=-1", "?limit=abc", "?q[]=name"]) {
      assert.equal((await request(`/users${suffix}`)).status, 400);
    }
    for (const id of ["invalid", "0", "-1", "2147483648"]) {
      assert.equal((await request(`/users/${id}`, { method: "PUT", body: {} })).status, 400);
    }
    assert.equal((await request("/users/999", { method: "PUT", body: {} })).status, 404);
    for (const changes of [{ name: " " }, { name: 42 }, { name: "x".repeat(101) }, { email: "invalid" }, { role: "owner" }]) {
      assert.equal((await request("/users/2", { method: "PUT", body: { name: "Customer", email: "customer@example.com", role: "user", ...changes } })).status, 400);
    }
  });
});

describe("Admin password changes", () => {
  it("stores a hash and allows login only with the replacement password", async () => {
    const response = await request("/users/2/password", { method: "PUT", body: { newPassword: "replacement-password" } });
    assert.equal(response.status, 200);
    assert.deepEqual(response.data, { success: true });
    const hash = (await db.query("SELECT password FROM users WHERE id = 2")).rows[0].password;
    assert.notEqual(hash, "replacement-password");
    assert.notEqual(hash, originalHash);
    assert.equal(await bcrypt.compare("replacement-password", hash), true);
    assert.equal((await request("/auth/login", { id: null, method: "POST", body: { email: "customer@example.com", password: "original-password" } })).status, 401);
    assert.equal((await request("/auth/login", { id: null, method: "POST", body: { email: "customer@example.com", password: "replacement-password" } })).status, 200);
  });

  it("validates password size and missing users without changing existing passwords", async () => {
    for (const newPassword of [undefined, null, 123456, "12345", "x".repeat(73), "é".repeat(37)]) {
      assert.equal((await request("/users/2/password", { method: "PUT", body: { newPassword } })).status, 400);
    }
    assert.equal((await db.query("SELECT password FROM users WHERE id = 2")).rows[0].password, originalHash);
    assert.equal((await request("/users/999/password", { method: "PUT", body: { newPassword: "replacement-password" } })).status, 404);
  });
});
