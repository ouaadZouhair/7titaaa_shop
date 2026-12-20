import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { after, before, beforeEach, describe, it } from "node:test";
import bcrypt from "bcryptjs";
import express from "express";
import jwt from "jsonwebtoken";
import sharp from "sharp";
import { PGlite } from "@electric-sql/pglite";
import { pool } from "../config/db.js";
import { ensureUsersTable } from "../models/userModel.js";

process.env.UPLOAD_MAX_FILE_SIZE_MB = "1";
process.env.UPLOAD_MAX_FILES = "3";
process.env.JWT_SECRET = "isolated-image-upload-tests";

const { createUploadsRouter } = await import("../routes/uploads.js");
const { uploadImagesToSupabase } = await import("../middleware/upload.js");
const { ImageOptimizationError, getImageOptimizationConfig, optimizeImage } = await import("../services/imageOptimizer.js");

const db = new PGlite();
const originalPoolQuery = pool.query;
pool.query = (sql, params) => db.query(sql, params);

let server;
let baseUrl;
let originalPasswordHash;
const uploadedObjects = [];
const filesToRemove = new Set();
const storedImages = new Map();

const createStorageClient = ({ failAtUpload = 0 } = {}) => {
  let uploadCount = 0;
  const bucket = {
    async upload(path, buffer, options) {
      uploadCount += 1;
      if (uploadCount === failAtUpload) return { error: new Error("simulated storage failure") };
      const object = { path, buffer: Buffer.from(buffer), options };
      uploadedObjects.push(object);
      storedImages.set(path, object);
      return { error: null };
    },
    getPublicUrl(path) {
      return { data: { publicUrl: `https://storage.example.test/products/${path}` } };
    },
    async remove(paths) {
      for (const path of paths) {
        filesToRemove.add(path);
        storedImages.delete(path);
      }
      return { error: null };
    },
  };
  return { storage: { from(bucketName) {
    assert.equal(bucketName, "products");
    return bucket;
  } } };
};

const createPng = async (width = 48, height = 24, background = { r: 240, g: 50, b: 20, alpha: 0.5 }) =>
  sharp({ create: { width, height, channels: 4, background } }).png().toBuffer();

const createJpeg = async (width = 1800, height = 900, orientation) => {
  const raw = randomBytes(width * height * 3);
  let image = sharp(raw, { raw: { width, height, channels: 3 } }).jpeg({ quality: 100 });
  if (orientation) image = image.withMetadata({ orientation });
  return image.toBuffer();
};

const createAnimatedGif = async () => {
  const width = 8;
  const pageHeight = 4;
  const frameSize = width * pageHeight * 4;
  const raw = Buffer.alloc(frameSize * 2);
  for (let offset = 0; offset < raw.length; offset += 4) {
    const secondFrame = offset >= frameSize;
    raw[offset] = secondFrame ? 20 : 240;
    raw[offset + 1] = secondFrame ? 40 : 10;
    raw[offset + 2] = secondFrame ? 230 : 10;
    raw[offset + 3] = 255;
  }
  return sharp(raw, { raw: { width, height: pageHeight * 2, channels: 4, pageHeight } })
    .gif({ loop: 0, delay: [70, 120] })
    .toBuffer();
};

const asFile = (buffer, mimetype, originalname = "../../unsafe-name.png") => ({ buffer, mimetype, originalname });

const requestUpload = async ({ files = [], role = "admin", field = "files", token } = {}) => {
  const form = new FormData();
  for (const { buffer, mimetype, name = "../../unsafe-name.png" } of files) {
    form.append(field, new Blob([buffer], { type: mimetype }), name);
  }
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  else if (role) headers.Authorization = `Bearer ${jwt.sign(
    { sub: role === "admin" ? 1 : 2, email: `${role}@example.com`, role },
    process.env.JWT_SECRET,
    { expiresIn: "1h" }
  )}`;
  const response = await fetch(`${baseUrl}/uploads`, { method: "POST", headers, body: form });
  return { status: response.status, data: await response.json() };
};

before(async () => {
  await ensureUsersTable(db);
  originalPasswordHash = await bcrypt.hash("test-password", 10);
  const app = express();
  const supabase = createStorageClient();
  app.use("/uploads", createUploadsRouter({
    saveImages: files => uploadImagesToSupabase(files, { supabase }),
  }));
  app.use((err, _req, res, _next) => res.status(err.status || 500).json({ message: err.message }));
  server = app.listen(0, "127.0.0.1");
  await new Promise((resolve, reject) => {
    server.once("listening", resolve);
    server.once("error", reject);
  });
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

beforeEach(async () => {
  await db.exec("TRUNCATE users RESTART IDENTITY");
  await db.query(
    "INSERT INTO users (name, email, password, role) VALUES ($1, $2, $3, 'admin'), ($4, $5, $3, 'user')",
    ["Admin", "admin@example.com", originalPasswordHash, "Customer", "customer@example.com"]
  );
  uploadedObjects.length = 0;
  filesToRemove.clear();
  storedImages.clear();
});

after(async () => {
  if (server) {
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
  }
  pool.query = originalPoolQuery;
  await db.close();
  await pool.end();
});

describe("Central image optimizer", () => {
  it("resizes JPEG to WebP within the maximum dimensions and maintains aspect ratio", async () => {
    const input = await createJpeg();
    const result = await optimizeImage(asFile(input, "image/jpeg"));
    const metadata = await sharp(result.buffer).metadata();
    assert.equal(metadata.format, "webp");
    assert.equal(result.info.width, 1600);
    assert.equal(result.info.height, 800);
    assert.equal(result.info.width / result.info.height, 2);
    assert.ok(result.buffer.length < input.length, "high-quality JPEG is reduced at default WebP quality");
    assert.equal(metadata.exif, undefined);
    assert.equal(metadata.icc, undefined);
    assert.equal(metadata.xmp, undefined);
  });

  it("accepts the image/jpg MIME alias", async () => {
    const result = await optimizeImage(asFile(await createJpeg(48, 24), "image/jpg"));
    assert.equal(result.inputFormat, "jpeg");
    assert.equal((await sharp(result.buffer).metadata()).format, "webp");
  });

  it("auto-orients EXIF images before resizing and removes the orientation metadata", async () => {
    const input = await createJpeg(80, 40, 6);
    const result = await optimizeImage(asFile(input, "image/jpeg"));
    const metadata = await sharp(result.buffer).metadata();
    assert.equal(result.info.width, 40);
    assert.equal(result.info.height, 80);
    assert.equal(metadata.orientation, undefined);
    assert.equal(metadata.exif, undefined);
  });

  it("keeps small PNGs at their original dimensions and preserves transparency", async () => {
    const result = await optimizeImage(asFile(await createPng(), "image/png"));
    const metadata = await sharp(result.buffer).metadata();
    assert.equal(result.info.width, 48);
    assert.equal(result.info.height, 24);
    assert.equal(metadata.format, "webp");
    assert.equal(metadata.hasAlpha, true);
  });

  it("optimizes an existing WebP and preserves animated GIF frames and timing", async () => {
    const existingWebp = await sharp(await createPng(80, 40)).webp({ quality: 95 }).toBuffer();
    const optimizedWebp = await optimizeImage(asFile(existingWebp, "image/webp"));
    assert.equal((await sharp(optimizedWebp.buffer).metadata()).format, "webp");
    assert.ok(!optimizedWebp.buffer.equals(existingWebp));

    const gif = await createAnimatedGif();
    const result = await optimizeImage(asFile(gif, "image/gif", "animation.gif"));
    const metadata = await sharp(result.buffer, { animated: true }).metadata();
    assert.equal(metadata.format, "webp");
    assert.equal(metadata.pages, 2);
    assert.deepEqual(metadata.delay, [70, 120]);
  });

  it("converts AVIF to WebP", async () => {
    const avif = await sharp(await createPng(32, 16)).avif({ quality: 70 }).toBuffer();
    const result = await optimizeImage(asFile(avif, "image/avif", "product.avif"));
    assert.equal(result.inputFormat, "avif");
    assert.equal((await sharp(result.buffer).metadata()).format, "webp");
  });

  it("rejects unsupported, corrupted, mismatched, and oversized pixel inputs", async () => {
    await assert.rejects(
      optimizeImage(asFile(Buffer.from("<svg></svg>"), "image/svg+xml")),
      error => error instanceof ImageOptimizationError && error.status === 415
    );
    await assert.rejects(
      optimizeImage(asFile(Buffer.from("not an image"), "image/png")),
      error => error instanceof ImageOptimizationError && error.status === 400
    );
    await assert.rejects(
      optimizeImage(asFile(await createPng(), "image/jpeg")),
      error => error instanceof ImageOptimizationError && error.status === 415
    );
    await assert.rejects(
      optimizeImage(asFile(await createPng(32, 16), "image/png"), { ...getImageOptimizationConfig(), maxPixels: 100 }),
      error => error instanceof ImageOptimizationError && error.status === 413
    );
  });

  it("reads bounded optimization settings from environment variables", () => {
    const config = getImageOptimizationConfig({
      IMAGE_MAX_WIDTH: "1200",
      IMAGE_MAX_HEIGHT: "1000",
      IMAGE_WEBP_QUALITY: "72",
      IMAGE_MAX_PIXELS: "2000000",
    });
    assert.deepEqual(config, { maxWidth: 1200, maxHeight: 1000, quality: 72, maxPixels: 2_000_000 });
    assert.equal(getImageOptimizationConfig({ IMAGE_MAX_WIDTH: "999999" }).maxWidth, 1600);
  });
});

describe("Supabase image storage", () => {
  it("stores only unique WebP outputs with the correct content type", async () => {
    const supabase = createStorageClient();
    const urls = await uploadImagesToSupabase([
      asFile(await createPng(), "image/png"),
      asFile(await createPng(32, 16), "image/png"),
    ], { supabase });

    assert.equal(urls.length, 2);
    assert.notEqual(uploadedObjects[0].path, uploadedObjects[1].path);
    for (const object of uploadedObjects) {
      assert.match(object.path, /^[0-9a-f-]{36}\.webp$/i);
      assert.equal(object.options.contentType, "image/webp");
      assert.equal((await sharp(object.buffer).metadata()).format, "webp");
    }
    assert.match(urls[0], /[0-9a-f-]{36}\.webp$/i);
  });

  it("cleans up previously stored objects if a multi-image batch fails", async () => {
    const supabase = createStorageClient();
    await assert.rejects(uploadImagesToSupabase([
      asFile(await createPng(), "image/png"),
      asFile(Buffer.from("corrupt"), "image/png"),
    ], { supabase }), ImageOptimizationError);
    assert.equal(uploadedObjects.length, 1);
    assert.equal(filesToRemove.has(uploadedObjects[0].path), true);
    assert.equal(storedImages.size, 0);
  });

  it("reports storage errors and removes earlier files from the failed batch", async () => {
    const supabase = createStorageClient({ failAtUpload: 2 });
    await assert.rejects(uploadImagesToSupabase([
      asFile(await createPng(), "image/png"),
      asFile(await createPng(32, 16), "image/png"),
    ], { supabase }), error => error.status === 502);
    assert.equal(storedImages.size, 0);
    assert.equal(filesToRemove.size, 1);
  });
});

describe("Authenticated single and multiple image uploads", () => {
  it("preserves the single image { url } API response and safely replaces the input filename", async () => {
    const response = await requestUpload({ files: [{ buffer: await createPng(), mimetype: "image/png" }], field: "file" });
    assert.equal(response.status, 201);
    assert.deepEqual(Object.keys(response.data), ["url"]);
    assert.match(response.data.url, /[0-9a-f-]{36}\.webp$/i);
    assert.equal(uploadedObjects.length, 1);
    assert.doesNotMatch(uploadedObjects[0].path, /unsafe|\.\./);
  });

  it("accepts multiple image files and returns all optimized URLs", async () => {
    const response = await requestUpload({ files: [
      { buffer: await createPng(), mimetype: "image/png" },
      { buffer: await createPng(32, 16), mimetype: "image/png", name: "second.png" },
    ] });
    assert.equal(response.status, 201);
    assert.equal(response.data.urls.length, 2);
    assert.equal(uploadedObjects.length, 2);
    for (const object of uploadedObjects) assert.equal((await sharp(object.buffer).metadata()).format, "webp");
  });

  it("rejects unsupported formats and corrupt images through the upload API", async () => {
    const unsupported = await requestUpload({
      files: [{ buffer: Buffer.from("<svg></svg>"), mimetype: "image/svg+xml" }],
      field: "file",
    });
    assert.equal(unsupported.status, 415);

    const corrupt = await requestUpload({
      files: [{ buffer: Buffer.from("not an image"), mimetype: "image/png" }],
      field: "file",
    });
    assert.equal(corrupt.status, 400);
    assert.equal(uploadedObjects.length, 0);
  });

  it("preserves authentication and rejects customers and missing files", async () => {
    const file = { buffer: await createPng(), mimetype: "image/png" };
    assert.equal((await requestUpload({ role: null, files: [file] })).status, 401);
    assert.equal((await requestUpload({ role: "user", files: [file] })).status, 403);
    const response = await fetch(`${baseUrl}/uploads`, {
      method: "POST",
      headers: { Authorization: `Bearer ${jwt.sign({ sub: 1, role: "admin" }, process.env.JWT_SECRET)}` },
      body: new FormData(),
    });
    assert.equal(response.status, 400);
  });

  it("rejects excessive single-file byte size and multiple-file counts", async () => {
    const tooLarge = Buffer.alloc(1024 * 1024 + 1, 1);
    const oversizedResponse = await requestUpload({ files: [{ buffer: tooLarge, mimetype: "image/png" }], field: "file" });
    assert.equal(oversizedResponse.status, 413);

    const files = await Promise.all(Array.from({ length: 4 }, async () => ({
      buffer: await createPng(2, 2),
      mimetype: "image/png",
    })));
    const tooManyResponse = await requestUpload({ files });
    assert.equal(tooManyResponse.status, 413);
  });
});
