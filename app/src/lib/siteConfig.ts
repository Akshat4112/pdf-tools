/** The project can be built for its original GitHub Pages path or dedicated
 * domain. The old target remains the default until Pages is bound to the
 * new domain. Vite injects the selection at compile time in the browser;
 * Node-based build/validation scripts use the same explicit environment flag.
 */
declare const __PDF_TOOLS_CUSTOM_DOMAIN__: boolean

const runtime = globalThis as typeof globalThis & {
  process?: { env?: Record<string, string | undefined> }
}

export const CUSTOM_DOMAIN = typeof __PDF_TOOLS_CUSTOM_DOMAIN__ !== 'undefined'
  ? __PDF_TOOLS_CUSTOM_DOMAIN__
  : runtime.process?.env?.PDF_TOOLS_CUSTOM_DOMAIN === '1'

export const SITE_ORIGIN = CUSTOM_DOMAIN ? 'https://mypdfplace.de' : 'https://akshat4112.github.io'
export const SITE_BASE = CUSTOM_DOMAIN ? '/' : '/pdf-tools/'
export const SITE_URL = SITE_ORIGIN + SITE_BASE
export const siteHref = (path: string) => SITE_BASE + path.replace(/^\//, '')
