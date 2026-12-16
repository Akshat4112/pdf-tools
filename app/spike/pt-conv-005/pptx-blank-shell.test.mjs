import test from 'node:test'
import assert from 'node:assert/strict'
import { makeBlankPptxShell } from './pptx-blank-shell.mjs'

const read = (parts, path) => new TextDecoder().decode(parts.get(path))

test('blank shell has only seven authored parts, and declares their content types', () => {
  const { parts, contentTypes } = makeBlankPptxShell()
  assert.deepEqual([...parts.keys()].sort(), [
    '_rels/.rels', 'ppt/presProps.xml', 'ppt/slideLayouts/_rels/slideLayout7.xml.rels', 'ppt/slideLayouts/slideLayout7.xml',
    'ppt/slideMasters/_rels/slideMaster1.xml.rels', 'ppt/slideMasters/slideMaster1.xml', 'ppt/theme/theme1.xml',
  ])
  assert.match(read(parts, 'ppt/presProps.xml'), /<p:presentationPr xmlns:p="http:\/\/schemas.openxmlformats.org\/presentationml\/2006\/main"\/>/)
  assert.match(contentTypes, /PartName="\/ppt\/presProps.xml" ContentType="application\/vnd.openxmlformats-officedocument.presentationml.presProps\+xml"/)
  assert.match(contentTypes, /Extension="rels"/)
  assert.deepEqual([...contentTypes.matchAll(/PartName="([^"]+)"/g)].map(m => m[1]), [
    '/ppt/presentation.xml', '/ppt/slideMasters/slideMaster1.xml',
    '/ppt/slideLayouts/slideLayout7.xml', '/ppt/presProps.xml', '/ppt/theme/theme1.xml',
  ])
})

test('fixed root, master, layout and theme relationships have only expected internal targets', () => {
  const { parts } = makeBlankPptxShell()
  const check = (path, expected) => {
    const value = read(parts, path)
    assert.doesNotMatch(value, /TargetMode=/)
    assert.deepEqual([...value.matchAll(/Target="([^"]+)"/g)].map(m => m[1]), expected)
  }
  check('_rels/.rels', ['ppt/presentation.xml']) // Added by the slide graph.
  check('ppt/slideMasters/_rels/slideMaster1.xml.rels', ['../slideLayouts/slideLayout7.xml', '../theme/theme1.xml'])
  check('ppt/slideLayouts/_rels/slideLayout7.xml.rels', ['../slideMasters/slideMaster1.xml'])
  assert.match(read(parts, 'ppt/slideLayouts/slideLayout7.xml'), /type="blank"/)
  assert.match(read(parts, 'ppt/slideMasters/slideMaster1.xml'), /p:sldLayoutId id="2147483649" r:id="rId1"/)
})

test('each call creates deterministic but independently mutable part bytes', () => {
  const first = makeBlankPptxShell()
  const second = makeBlankPptxShell()
  assert.deepEqual(first, second)
  first.parts.get('_rels/.rels')[0] = 0
  first.parts.clear()
  assert.deepEqual(second, makeBlankPptxShell())
})
