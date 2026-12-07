import type { ImageMetadata } from '../engines/imageMetadata'
import { toolError } from '../registry'
import { overlayDefaults, overlayPlacement, type OverlayPosition, type OverlayViewport } from './overlayPlan'
import { layoutEditorImage } from '../editor/content'

export const STAMP_POSITIONS = ['top-left', 'top-center', 'top-right', 'center', 'bottom-left', 'bottom-center', 'bottom-right'] as const satisfies readonly OverlayPosition[]
export interface ImageStampOptions {
  position: typeof STAMP_POSITIONS[number]
  /** A cap on both visible page dimensions, after margins. */
  sizePercent: number
  opacity: number
  margin: number
}
export const IMAGE_STAMP_DEFAULTS: Readonly<ImageStampOptions> = Object.freeze({ position: 'center', sizePercent: 25, opacity: 0.4, margin: 18 })
export const STAMP_IMAGE_MAX_BYTES = 12 * 1024 * 1024

type Matrix = [number, number, number, number, number, number]
export interface ImageStampPlacement { viewportMatrix: Matrix; imageMatrix: Matrix; width: number; height: number }
const invalidSettings = () => toolError('E-CONFIG-01', 'Choose a position, size from 5–90%, opacity from 1–100%, and margin from 0–144 pt.', 'fix-field')
export function normalizeImageStampOptions(input: Partial<ImageStampOptions> = {}): ImageStampOptions {
  const { position, sizePercent, opacity, margin } = { ...IMAGE_STAMP_DEFAULTS, ...input }
  if (!STAMP_POSITIONS.includes(position) || !Number.isInteger(sizePercent) || sizePercent < 5 || sizePercent > 90 ||
      !Number.isFinite(opacity) || opacity < 0.01 || opacity > 1 || !Number.isFinite(margin) || margin < 0 || margin > 144) throw invalidSettings()
  return { position, sizePercent, opacity, margin }
}

/** Position an upright stamp in visible page space, not in unrotated MediaBox space. */
export function planImageStamp(view: OverlayViewport, metadata: ImageMetadata, options: ImageStampOptions): ImageStampPlacement {
  const checked = normalizeImageStampOptions(options)
  const swap = metadata.orientation >= 5
  const w = swap ? metadata.height : metadata.width, h = swap ? metadata.width : metadata.height
  const widthAvailable = view.width - 2 * checked.margin, heightAvailable = view.height - 2 * checked.margin
  const factor = Math.min(widthAvailable / w, heightAvailable / h) * checked.sizePercent / 100
  const width = w * factor, height = h * factor
  if (!(width >= 1 && height >= 1) || !Number.isFinite(factor)) throw toolError('E-CONFIG-01', 'The image does not fit on this page. Reduce the margin, increase the size, or use an image with less extreme proportions.', 'fix-field')
  // An image's local rectangle starts at baseline (no descent) and has no rotation
  // in the viewer. Reuse the verified overlay inverse to place it in PDF units.
  const placement = overlayPlacement(view, width, height, 0, { ...overlayDefaults('watermark'), position: checked.position, margin: checked.margin })
  const [a, b, c, d, e, f] = layoutEditorImage(metadata, width, height)
  return {
    viewportMatrix: placement.matrix,
    imageMatrix: [a, b, c, d, e + placement.x, f + placement.y],
    width, height,
  }
}
