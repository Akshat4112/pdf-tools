const widescreen = Object.freeze({ width: 12192000, height: 6858000 })

function positiveInteger(value) {
  return Number.isSafeInteger(value) && value > 0
}

function positiveFinite(value) {
  return Number.isFinite(value) && value > 0
}

function roundedRatio(numerator, denominator) {
  return Number((numerator + denominator / 2n) / denominator)
}

/**
 * widthPt and heightPt come from the scale-1 PDF viewport, after PDF crop and
 * rotation. A caller must supply its own raster budgets and decide whether to
 * ask for another DPI. This plan never silently lowers resolution.
 */
export function planSlideImage({ widthPt, heightPt, dpi, maxSide, maxPixels, slide = widescreen }) {
  if (![widthPt, heightPt, dpi].every(positiveFinite) ||
      ![maxSide, maxPixels, slide.width, slide.height].every(positiveInteger)) {
    throw new RangeError('Invalid slide, raster, or budget dimensions')
  }

  const scale = dpi / 72
  const pixelWidth = Math.ceil(widthPt * scale)
  const pixelHeight = Math.ceil(heightPt * scale)
  if (![pixelWidth, pixelHeight].every(positiveInteger) ||
      pixelWidth > maxSide || pixelHeight > maxSide ||
      pixelWidth > Math.floor(maxPixels / pixelHeight)) {
    throw new RangeError('Selected DPI exceeds the raster budget')
  }

  const [pw, ph, sw, sh] = [pixelWidth, pixelHeight, slide.width, slide.height].map(BigInt)
  const widthLimited = sw * ph <= sh * pw
  const width = widthLimited ? slide.width : roundedRatio(sh * pw, ph)
  const height = widthLimited ? roundedRatio(sw * ph, pw) : slide.height
  if (width === 0 || height === 0) throw new RangeError('Image cannot fit at slide precision')

  return {
    scale,
    pixelWidth,
    pixelHeight,
    picture: {
      x: Math.floor((slide.width - width) / 2),
      y: Math.floor((slide.height - height) / 2),
      width,
      height,
    },
  }
}
