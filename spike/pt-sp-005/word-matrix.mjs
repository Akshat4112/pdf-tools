/**
 * Make an invisible text placement from an OCR pixel box in the same viewport
 * that rendered the page, using PDF.js's default (Y-flipped) viewport.
 * The caller still owns font coverage, rendering mode, and page policy.
 */
export function planOcrWordMatrix(viewport, box, measureWidth) {
  const { width, height, transform } = viewport ?? {}
  if (![width, height].every(v => Number.isFinite(v) && v > 0) ||
      !Array.isArray(transform) || transform.length !== 6 || !transform.every(Number.isFinite)) {
    throw new RangeError('Invalid OCR viewport')
  }

  const { x0, x1, y0, y1 } = box ?? {}
  if (![x0, x1, y0, y1].every(Number.isFinite) || x0 < 0 || y0 < 0 ||
      x1 <= x0 || y1 <= y0 || x1 > width || y1 > height) {
    throw new RangeError('Word box is outside the OCR viewport')
  }

  const [a, b, c, d, e, f] = transform
  const scale = Math.max(Math.abs(a), Math.abs(b), Math.abs(c), Math.abs(d))
  const det = a * d - b * c
  const aligned = (b === 0 && c === 0 && Math.abs(a) === Math.abs(d)) ||
    (a === 0 && d === 0 && Math.abs(b) === Math.abs(c))
  if (!aligned || !Number.isFinite(det) || det >= 0) {
    throw new RangeError('Expected a scaled, flipped quarter-turn viewport')
  }

  const fontSize = (y1 - y0) / scale
  const inkWidth = (x1 - x0) / scale
  if (!(fontSize > 0) || !Number.isFinite(fontSize) || !(inkWidth > 0) || !Number.isFinite(inkWidth)) {
    throw new RangeError('Invalid OCR placement scale')
  }
  const glyphWidth = measureWidth(fontSize)
  if (!Number.isFinite(glyphWidth) || glyphWidth <= 0) throw new RangeError('Invalid glyph width')

  // Inverse viewport at the bottom-left; basis vectors for right and up.
  const dx = x0 - e
  const dy = y1 - f
  const x = (d * dx - c * dy) / det
  const y = (-b * dx + a * dy) / det
  const stretch = inkWidth / glyphWidth
  const matrix = [d / scale * -stretch, b / scale * stretch, -c / scale, a / scale, x, y]
  // Right maps through [d,-b]/det; up maps through [c,-a]/det.
  if (!matrix.every(Number.isFinite) || !(stretch > 0)) throw new RangeError('Invalid OCR text matrix')
  return { fontSize, matrix: matrix.map(v => v === 0 ? 0 : v) }
}

/**
 * Place a box measured on a cropped or resampled OCR bitmap. The caller must
 * pass the actual forward mapping: bitmap = viewport * scale + offset (pixels).
 * Bitmap dimensions check the OCR box but never determine the mapping.
 * Crops and resampling must not rotate, reflect, or stretch the bitmap.
 */
export function planOcrRasterWordMatrix(viewport, box, raster, measureWidth) {
  const { width, height, scale, offsetX, offsetY } = raster ?? {}
  if (![width, height].every(v => Number.isSafeInteger(v) && v > 0) ||
      !Number.isFinite(scale) || scale <= 0 ||
      ![offsetX, offsetY].every(Number.isFinite)) {
    throw new RangeError('Invalid OCR raster mapping')
  }
  const { x0, x1, y0, y1 } = box ?? {}
  if (![x0, x1, y0, y1].every(Number.isFinite) || x0 < 0 || y0 < 0 ||
      x1 <= x0 || y1 <= y0 || x1 > width || y1 > height) {
    throw new RangeError('Word box is outside the OCR raster')
  }
  return planOcrWordMatrix(viewport, {
    x0: (x0 - offsetX) / scale,
    x1: (x1 - offsetX) / scale,
    y0: (y0 - offsetY) / scale,
    y1: (y1 - offsetY) / scale,
  }, measureWidth)
}
