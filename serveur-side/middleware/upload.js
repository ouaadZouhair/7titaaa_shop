import multer from "multer";
import { randomUUID } from "node:crypto";
import { getSupabaseClient } from "../config/supabase.js";
import { getImageOptimizationConfig, optimizeImage } from "../services/imageOptimizer.js";

const BUCKET = process.env.SUPABASE_BUCKET || "products";
const positiveInteger = (value, fallback, max) => {
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed > 0 && parsed <= max ? parsed : fallback;
};
const MAX_FILE_SIZE_MB = positiveInteger(process.env.UPLOAD_MAX_FILE_SIZE_MB, 5, 25);
const MAX_FILES = positiveInteger(process.env.UPLOAD_MAX_FILES, 10, 20);
const MAX_CONCURRENT_UPLOADS = positiveInteger(process.env.UPLOAD_MAX_CONCURRENT_REQUESTS, 2, 8);
let activeUploads = 0;
const IMAGE_MIMES = new Set([
  "image/jpeg",
  "image/jpg",
  "image/png",
  "image/webp",
  "image/gif",
  "image/avif",
]);

// Keep image uploads in memory; processing never writes temporary files.
export const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: MAX_FILE_SIZE_MB * 1024 * 1024,
    files: MAX_FILES + 1,
    parts: MAX_FILES + 2,
    fieldNameSize: 100,
  },
  fileFilter: (_req, file, cb) => {
    if (IMAGE_MIMES.has(file.mimetype?.toLowerCase())) return cb(null, true);
    const error = new Error("Upload a JPEG, PNG, WebP, GIF, or AVIF image.");
    error.status = 415;
    cb(error);
  },
});

/** Reject excess upload requests before Multer buffers their file bodies. */
export const limitConcurrentUploads = (_req, res, next) => {
  if (activeUploads >= MAX_CONCURRENT_UPLOADS) {
    return res.status(503).json({ message: "Image uploads are busy. Please try again shortly." });
  }

  activeUploads += 1;
  let released = false;
  const release = () => {
    if (released) return;
    released = true;
    activeUploads -= 1;
  };
  res.once("finish", release);
  res.once("close", release);
  next();
};

/**
 * Upload a file buffer to Supabase Storage and return its public URL.
 * @param {Express.Multer.File} file  — req.file from multer
 * @returns {Promise<string>} public URL to the optimized WebP image
 */
export async function uploadToSupabase(file) {
  const [url] = await uploadImagesToSupabase([file]);
  return url;
}

/** Optimize and store an image batch. Returns public WebP URLs in input order. */
export async function uploadImagesToSupabase(files, { supabase = getSupabaseClient() } = {}) {
  const urls = [];
  const storedPaths = [];
  const bucket = supabase.storage.from(BUCKET);

  try {
    for (const file of files) {
      const { buffer } = await optimizeImage(file, getImageOptimizationConfig());
      const filename = `${randomUUID()}.webp`;
      const { error } = await bucket.upload(filename, buffer, {
        contentType: "image/webp",
        upsert: false,
      });

      if (error) {
        throw Object.assign(new Error("Could not store the optimized image."), { status: 502, cause: error });
      }

      storedPaths.push(filename);
      urls.push(bucket.getPublicUrl(filename).data.publicUrl);
    }
    return urls;
  } catch (error) {
    // A rejected file or storage failure must not leave orphaned objects from a batch.
    if (storedPaths.length) {
      await bucket.remove(storedPaths).catch(() => {});
    }
    throw error;
  }
}

export const uploadLimits = Object.freeze({
  maxFileSizeMb: MAX_FILE_SIZE_MB,
  maxFiles: MAX_FILES,
  maxConcurrentRequests: MAX_CONCURRENT_UPLOADS,
});
