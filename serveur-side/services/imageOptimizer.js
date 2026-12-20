import sharp from "sharp";

const DEFAULTS = Object.freeze({
  maxWidth: 1600,
  maxHeight: 1600,
  quality: 80,
  maxPixels: 40_000_000,
});

const MIME_FORMATS = Object.freeze({
  "image/jpeg": "jpeg",
  "image/jpg": "jpeg",
  "image/png": "png",
  "image/webp": "webp",
  "image/gif": "gif",
  "image/avif": "avif",
});

const clampInteger = (value, fallback, min, max) => {
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed >= min && parsed <= max ? parsed : fallback;
};

export const getImageOptimizationConfig = (env = process.env) => ({
  maxWidth: clampInteger(env.IMAGE_MAX_WIDTH, DEFAULTS.maxWidth, 1, 4096),
  maxHeight: clampInteger(env.IMAGE_MAX_HEIGHT, DEFAULTS.maxHeight, 1, 4096),
  quality: clampInteger(env.IMAGE_WEBP_QUALITY, DEFAULTS.quality, 1, 100),
  maxPixels: clampInteger(env.IMAGE_MAX_PIXELS, DEFAULTS.maxPixels, 1, 100_000_000),
});

export class ImageOptimizationError extends Error {
  constructor(message, status = 400, options = {}) {
    super(message, options);
    this.name = "ImageOptimizationError";
    this.status = status;
  }
}

const actualFormat = metadata => {
  if (metadata.format === "heif" && metadata.compression === "av1") return "avif";
  return metadata.format;
};

const supportedInput = ({ buffer }, config) => sharp(buffer, {
  animated: true,
  failOn: "warning",
  limitInputPixels: config.maxPixels,
  sequentialRead: true,
});

/** Validate untrusted image bytes and return a metadata-free WebP buffer. */
export const optimizeImage = async (file, config = getImageOptimizationConfig()) => {
  if (!Buffer.isBuffer(file?.buffer) || file.buffer.length === 0) {
    throw new ImageOptimizationError("The uploaded image is empty.");
  }

  const expectedFormat = MIME_FORMATS[file.mimetype?.toLowerCase()];
  if (!expectedFormat) {
    throw new ImageOptimizationError("Upload a JPEG, PNG, WebP, GIF, or AVIF image.", 415);
  }

  let metadata;
  try {
    metadata = await supportedInput(file, config).metadata();
  } catch (cause) {
    const exceedsLimit = /pixel limit|exceeds.*pixels?/i.test(cause.message || "");
    throw new ImageOptimizationError(
      exceedsLimit ? "The image exceeds the maximum pixel count." : "The uploaded file is not a valid, complete image.",
      exceedsLimit ? 413 : 400,
      { cause }
    );
  }

  const detectedFormat = actualFormat(metadata);
  if (detectedFormat !== expectedFormat) {
    throw new ImageOptimizationError("The image content does not match its declared format.", 415);
  }

  const pages = metadata.pages || 1;
  const pageHeight = metadata.pageHeight || metadata.height;
  if (!metadata.width || !pageHeight || metadata.width * pageHeight * pages > config.maxPixels) {
    throw new ImageOptimizationError("The image exceeds the maximum pixel count.", 413);
  }

  try {
    const animated = pages > 1;
    const webpOptions = { quality: config.quality, effort: 3 };
    if (animated) {
      webpOptions.loop = metadata.loop ?? 0;
      webpOptions.delay = metadata.delay;
    }

    const { data, info } = await supportedInput(file, config)
      .rotate()
      .resize({
        width: config.maxWidth,
        height: config.maxHeight,
        fit: "inside",
        withoutEnlargement: true,
      })
      .webp(webpOptions)
      .toBuffer({ resolveWithObject: true });

    if (info.format !== "webp" || !data.length) {
      throw new Error("The WebP encoder returned an invalid image.");
    }
    return { buffer: data, info, inputFormat: detectedFormat };
  } catch (cause) {
    const exceedsLimit = /pixel limit|exceeds.*pixels?/i.test(cause.message || "");
    throw new ImageOptimizationError(
      exceedsLimit ? "The image exceeds the maximum pixel count." : "The image could not be optimized.",
      exceedsLimit ? 413 : 400,
      { cause }
    );
  }
};

// Limit work submitted to libvips per server process. Upload batches themselves
// are optimized sequentially by the storage service.
sharp.concurrency(clampInteger(process.env.IMAGE_PROCESSING_CONCURRENCY, 1, 1, 4));
