# Image Optimization Implementation Checklist

- [x] Add and lock Sharp as a server dependency.
- [x] Build one reusable, asynchronous image optimization service.
- [x] Validate supported image MIME types against actual decoded image formats.
- [x] Convert JPEG, PNG, AVIF, GIF, and existing WebP images to metadata-free WebP.
- [x] Preserve animation, auto-orient images, resize within configured bounds, and keep aspect ratio without enlarging small images.
- [x] Limit upload bytes, decoded pixels, batch file count, and image-processing concurrency.
- [x] Store UUID-named `.webp` objects and clean up incomplete upload batches.
- [x] Keep the authenticated single-image upload response compatible and add multi-image uploads.
- [x] Cover single/multiple API uploads, supported/unsupported/corrupt images, and WebP output properties in isolated tests.
- [x] Document image settings, response shapes, legacy image URLs, and upload behavior.
- [x] Run and review the image upload test results before marking this checklist complete.
