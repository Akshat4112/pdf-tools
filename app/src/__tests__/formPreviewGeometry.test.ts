import { describe, expect, it } from 'vitest'
import { previewWidgets, type FormViewport } from '../tools/formPreviewGeometry'

const rotated: FormViewport = { width: 360, height: 270,
  convertToViewportPoint: (x, y) => [1.5 * (y - 50), 1.5 * (x - 30)] }
const widget = { id: '1R', subtype: 'Widget', fieldName: 'person.name', rect: [70, 80, 150, 100] }

describe('form targets share the preview viewport', () => {
  it('converts an offset CropBox, rotation and UserUnit to percentages', () => {
    expect(previewWidgets([widget], rotated)).toEqual([
      { id: '1R', name: 'person.name', tooltip: '', left: 45 / 360, top: 60 / 270,
        width: 30 / 360, height: 120 / 270 },
    ])
    const flipped: FormViewport = { ...rotated,
      convertToViewportPoint: (x, y) => [1.5 * (290 - y), 1.5 * (210 - x)] }
    expect(previewWidgets([widget], flipped)[0]).toMatchObject({ left: 285 / 360, top: 90 / 270,
      width: 30 / 360, height: 120 / 270 })
  })

  it('clips partially visible controls, and omits hidden, off-page and non-widget targets', () => {
    expect(previewWidgets([
      { ...widget, rect: [20, 250, 45, 300] },
      { ...widget, id: 'off', rect: [0, 0, 10, 10] },
      { ...widget, id: 'hidden', annotationFlags: 32 },
      { ...widget, id: 'link', subtype: 'Link' },
      { ...widget, id: 'bad', rect: [0, 0, NaN, 0] },
    ], rotated)).toEqual([{ id: '1R', name: 'person.name', tooltip: '', left: 300 / 360, top: 0,
      width: 60 / 360, height: 22.5 / 270 }])
  })
})
