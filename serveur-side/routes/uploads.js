import { Router } from "express";
import { limitConcurrentUploads, upload, uploadImagesToSupabase, uploadLimits } from "../middleware/upload.js";
import { requireAuth, requireRole } from "../middleware/auth.js";

const parseImageUploads = (req, res, next) => {
  upload.fields([
    { name: "file", maxCount: 1 },
    { name: "files", maxCount: uploadLimits.maxFiles },
  ])(req, res, (err) => {
    if (!err) return next();
    if (err.code === "LIMIT_FILE_SIZE" || err.code === "LIMIT_FILE_COUNT" || err.code === "LIMIT_PART_COUNT" || err.code === "LIMIT_UNEXPECTED_FILE") {
      return res.status(413).json({
        message: `Upload no more than ${uploadLimits.maxFiles} images, up to ${uploadLimits.maxFileSizeMb} MB each.`,
      });
    }
    return res.status(err.status || 400).json({ message: err.message || "Image upload failed." });
  });
};

export const createUploadsRouter = ({ saveImages = uploadImagesToSupabase } = {}) => {
  const router = Router();

  router.post("/", requireAuth, requireRole("admin"), limitConcurrentUploads, parseImageUploads, async (req, res, next) => {
    const singleFiles = req.files?.file || [];
    const multipleFiles = req.files?.files || [];
    if (!singleFiles.length && !multipleFiles.length) {
      return res.status(400).json({ message: "Select at least one image to upload." });
    }
    if (singleFiles.length && multipleFiles.length) {
      return res.status(400).json({ message: "Upload either 'file' or 'files' in one request." });
    }

    try {
      const single = singleFiles.length === 1;
      const urls = await saveImages(single ? singleFiles : multipleFiles);
      res.status(201).json(single ? { url: urls[0] } : { urls });
    } catch (err) {
      next(err);
    }
  });

  return router;
};

export default createUploadsRouter();
