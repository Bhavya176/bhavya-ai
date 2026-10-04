/**
 * Client-Side Image Optimizer
 * Dramatically reduces image payload size before storing in IndexedDB
 * or sending to AI vision models via API.
 *
 * Benefits:
 * - Downscales large 4K/12MP smartphone photos to optimal vision resolution (max 1600px).
 * - Encodes to modern compressed WebP/JPEG format (~85% quality).
 * - Reduces payload from 8MB-15MB down to 150KB-300KB (95%+ reduction!).
 * - Prevents HTTP 413 Payload Too Large errors and memory bloat.
 */

export interface OptimizedImageResult {
  dataUrl: string;
  mimeType: string;
  name: string;
  sizeBytes: number;
  originalSizeBytes: number;
}

export async function optimizeImageFile(
  file: File,
  maxDimension = 1600,
  quality = 0.85,
): Promise<OptimizedImageResult> {
  const originalSizeBytes = file.size;

  // 1. SVGs are vector text; do not rasterize with canvas
  if (file.type === "image/svg+xml" || file.name.toLowerCase().endsWith(".svg")) {
    const dataUrl: string = await new Promise((res, rej) => {
      const reader = new FileReader();
      reader.onload = () => res(reader.result as string);
      reader.onerror = rej;
      reader.readAsDataURL(file);
    });
    return {
      dataUrl,
      mimeType: "image/svg+xml",
      name: file.name,
      sizeBytes: originalSizeBytes,
      originalSizeBytes,
    };
  }

  // 2. Animated GIFs: keep as-is to preserve frames
  if (file.type === "image/gif" || file.name.toLowerCase().endsWith(".gif")) {
    const dataUrl: string = await new Promise((res, rej) => {
      const reader = new FileReader();
      reader.onload = () => res(reader.result as string);
      reader.onerror = rej;
      reader.readAsDataURL(file);
    });
    return {
      dataUrl,
      mimeType: "image/gif",
      name: file.name,
      sizeBytes: originalSizeBytes,
      originalSizeBytes,
    };
  }

  // 3. Raster images (PNG, JPEG, WebP, etc.): Load and resize via HTMLCanvasElement
  return new Promise((resolve, reject) => {
    const img = new Image();
    const objectUrl = URL.createObjectURL(file);

    img.onload = () => {
      URL.revokeObjectURL(objectUrl);

      let { width, height } = img;

      // Downscale if either dimension exceeds maxDimension
      if (width > maxDimension || height > maxDimension) {
        if (width > height) {
          height = Math.round((height * maxDimension) / width);
          width = maxDimension;
        } else {
          width = Math.round((width * maxDimension) / height);
          height = maxDimension;
        }
      }

      const canvas = document.createElement("canvas");
      canvas.width = width;
      canvas.height = height;

      const ctx = canvas.getContext("2d");
      if (!ctx) {
        // Fallback to raw FileReader if canvas context fails
        const reader = new FileReader();
        reader.onload = () =>
          resolve({
            dataUrl: reader.result as string,
            mimeType: file.type,
            name: file.name,
            sizeBytes: originalSizeBytes,
            originalSizeBytes,
          });
        reader.onerror = reject;
        reader.readAsDataURL(file);
        return;
      }

      // Draw image onto canvas
      ctx.drawImage(img, 0, 0, width, height);

      // Determine optimal output format: WebP if supported, fallback to JPEG
      const isPngTransparent = file.type === "image/png" && hasTransparency(ctx, width, height);
      const targetMime = isPngTransparent ? "image/png" : "image/webp";

      let dataUrl = canvas.toDataURL(targetMime, quality);

      // If browser doesn't support webp export, it defaults to png/jpeg
      if (!dataUrl.startsWith(`data:${targetMime}`)) {
        dataUrl = canvas.toDataURL("image/jpeg", quality);
      }

      // Approximate byte size of the base64 string
      const sizeBytes = Math.round((dataUrl.length * 3) / 4);

      resolve({
        dataUrl,
        mimeType: targetMime,
        name: file.name,
        sizeBytes,
        originalSizeBytes,
      });
    };

    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      // Fallback to basic file reader
      const reader = new FileReader();
      reader.onload = () =>
        resolve({
          dataUrl: reader.result as string,
          mimeType: file.type,
          name: file.name,
          sizeBytes: originalSizeBytes,
          originalSizeBytes,
        });
      reader.onerror = reject;
      reader.readAsDataURL(file);
    };

    img.src = objectUrl;
  });
}

/** Quick alpha channel sampler to detect if PNG needs alpha preservation */
function hasTransparency(ctx: CanvasRenderingContext2D, width: number, height: number): boolean {
  try {
    // Sample corners and center
    const samples = [
      [0, 0],
      [width - 1, 0],
      [0, height - 1],
      [width - 1, height - 1],
      [Math.floor(width / 2), Math.floor(height / 2)],
    ];
    for (const [x, y] of samples) {
      const pixel = ctx.getImageData(x, y, 1, 1).data;
      if (pixel[3] < 255) return true;
    }
    return false;
  } catch {
    return false;
  }
}
