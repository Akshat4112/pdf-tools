declare const __PDF_TOOLS_PUBLIC_BUILD_REVISION__: string | null

export function getPublicBuildRevision(): string | null {
  const value = typeof __PDF_TOOLS_PUBLIC_BUILD_REVISION__ === 'undefined'
    ? null
    : __PDF_TOOLS_PUBLIC_BUILD_REVISION__
  return typeof value === 'string' && /^[a-f0-9]{40}$/.test(value) ? value : null
}
