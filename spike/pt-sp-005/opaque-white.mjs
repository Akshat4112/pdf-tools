// Use the OCR spike's tested raster budget, not an app-wide limit.
const maxSide = 1600
const maxPixels = 1_250_000

/** Validate before creating a canvas or asking it for image data. */
export function assertOcrRasterSize(width, height) {
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) ||
      width < 1 || height < 1 || width > maxSide || height > maxSide ||
      width * height > maxPixels) {
    throw new RangeError('Raster exceeds OCR spike pixel budget')
  }
}

/** Only an entirely opaque, exactly white RGBA8 raster may skip OCR.
 * Run on the full rendered page before grayscale or contrast transforms.
 * Unsupported data must not be interpreted as a blank page.
 */
export function isOpaqueWhiteRaster(width, height, rgba) {
  assertOcrRasterSize(width, height)
  if (!(rgba instanceof Uint8ClampedArray)) {
    throw new TypeError('Expected an RGBA8 canvas image')
  }
  if (rgba.length !== 4 * width * height) {
    throw new RangeError('RGBA length does not match raster dimensions')
  }
  for (let i = 0; i < rgba.length; i++) {
    if (rgba[i] !== 255) return false
  }
  return true
}
