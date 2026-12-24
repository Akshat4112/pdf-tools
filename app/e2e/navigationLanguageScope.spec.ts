import { test,expect } from '@playwright/test'
import { PDFDocument } from 'pdf-lib'
import { SITE_BASE,siteHref } from '../src/lib/siteConfig'

async function source(){
 const pdf=await PDFDocument.create()
 pdf.addPage([180,240]);pdf.addPage([200,260])
 return Buffer.from(await pdf.save())
}

test('deep catalog navigation resets scroll and focuses main, native fragment and backward scroll retained',async({page})=>{
 await page.setViewportSize({width:320,height:700})
 await page.goto('./')
 // Intentional same-page fragment keeps native scrolling, not forward reset.
 const fragment=page.locator('a[href="#tool-catalog"]').filter({hasText:'View all tools'})
 await fragment.click()
 await expect(page).toHaveURL(url=>url.pathname===SITE_BASE&&url.hash==='#tool-catalog')
 await expect(page.locator('#tool-catalog')).toBeInViewport()
 const compress=page.getByRole('link',{name:'Open Compress PDF',exact:true})
 await compress.scrollIntoViewIfNeeded()
 const y=await page.evaluate(()=>scrollY)
 expect(y).toBeGreaterThan(300)
 await compress.click()
 await expect(page).toHaveURL(url=>url.pathname.replace(/\/$/,'')===siteHref('compress'))
 const main=page.getByRole('main'),heading=main.getByRole('heading',{name:'Compress PDF',exact:true,level:1})
 await expect(heading).toBeInViewport()
 await expect(main.getByRole('button',{name:'Choose files',exact:true})).toBeInViewport()
 await expect(main).toBeFocused()
 await expect.poll(()=>page.evaluate(()=>scrollY)).toBe(0)
 // Returning via native history should not be turned into scroll-to-top.
 await page.goBack()
 await expect(page).toHaveURL(url=>url.pathname===SITE_BASE&&url.hash==='#tool-catalog')
 await expect(compress).toBeInViewport()
 await expect.poll(()=>page.evaluate(()=>scrollY)).toBeGreaterThan(300)
 await page.goBack()
 await expect(page).toHaveURL(url=>url.pathname===SITE_BASE&&!url.hash)
 await expect(page.getByRole('heading',{name:'PDF tools that work in your browser.',exact:true})).toBeInViewport()
 await expect.poll(()=>page.evaluate(()=>scrollY)).toBe(0)
 // Forward traversals should likewise retain their saved public position.
 await page.goForward()
 await expect(page).toHaveURL(url=>url.pathname===SITE_BASE&&url.hash==='#tool-catalog')
 await expect.poll(()=>page.evaluate(()=>scrollY)).toBeGreaterThan(300)
 await page.goForward()
 await expect(page).toHaveURL(url=>url.pathname.replace(/\/$/,'')===siteHref('compress'))
 await expect(heading).toBeInViewport()
 await expect.poll(()=>page.evaluate(()=>scrollY)).toBe(0)
})

test('English-only tool exposes unavailable language and retains files on rejected language change',async({page})=>{
 await page.setViewportSize({width:320,height:700})
 await page.goto('compress/')
 await expect(page.getByRole('heading',{name:'Compress PDF',exact:true,level:1})).toBeVisible()
 const lang=page.getByRole('combobox',{name:'Language',exact:true})
 await expect(lang).toHaveValue('en')
 await expect(lang.locator('option[value=de]')).toHaveJSProperty('disabled',true)
 await expect(page.getByText('This page is available in English only.',{exact:true})).toBeVisible()
 await expect(lang).toHaveAccessibleDescription('This page is available in English only.')
 await lang.focus()
 await lang.press('d')
 await expect(lang).toHaveValue('en')
 await page.locator('input[type=file]').setInputFiles({name:'synthetic.pdf',mimeType:'application/pdf',buffer:await source()})
 await expect(page.locator('.file-row')).toHaveCount(1)
 // Guard a rejected change event as well as native disabled option.
 await lang.evaluate((el:HTMLSelectElement)=>{el.value='de';el.dispatchEvent(new Event('change',{bubbles:true}))})
 await expect(lang).toHaveValue('en')
 await expect(page.locator('html')).toHaveAttribute('lang','en')
 await expect(page).toHaveURL(url=>url.pathname===siteHref('compress/'))
 await expect(page.getByRole('combobox',{name:'Mode',exact:true})).toBeVisible()
 await expect(page.locator('.file-row')).toContainText('synthetic.pdf')
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true)
})

test('published DE and ES language pairs preserve same-tool source, range, scroll and selection focus',async({page})=>{
 await page.setViewportSize({width:390,height:844})
 await page.goto('split/')
 await page.locator('input[type=file]').setInputFiles({name:'synthetic.pdf',mimeType:'application/pdf',buffer:await source()})
 await page.getByRole('radio',{name:/Custom ranges/}).check()
 await page.locator('#split-ranges').fill('2, 1')
 const select=page.locator('.folio-language select')
 await select.focus()
 const y=await page.evaluate(()=>scrollY)
 await select.selectOption('de')
 await expect(page).toHaveURL(url=>url.pathname===siteHref('de/split/'))
 await expect(page.locator('html')).toHaveAttribute('lang','de')
 await expect(select).toBeFocused()
 await expect(page.locator('#split-ranges')).toHaveValue('2, 1')
 await expect(page.locator('.file-row')).toContainText('synthetic.pdf')
 await expect.poll(()=>page.evaluate(()=>scrollY)).toBe(y)
 await select.selectOption('es')
 await expect(page).toHaveURL(url=>url.pathname===siteHref('es/split/'))
 await expect(page.locator('html')).toHaveAttribute('lang','es')
 await expect(select).toBeFocused()
 await expect(page.locator('#split-ranges')).toHaveValue('2, 1')
 await expect(page.locator('.file-row')).toContainText('synthetic.pdf')
})

for(const sample of [
 {locale:'de',chunk:'GermanCatalogPage',heading:'PDF-Tools direkt im Browser verwenden',loading:'PDF-Werkzeuge werden geladen …'},
 {locale:'es',chunk:'SpanishCatalogPage',heading:'Herramientas PDF gratuitas en el navegador',loading:'Cargando las herramientas PDF…'},
] as const)test('cold localized catalog navigation keeps one focused main through lazy load: '+sample.locale,async({page})=>{
 await page.goto(sample.locale+'/split/')
 const logo=page.locator('.folio-home')
 await expect(logo).toHaveAttribute('href',siteHref(sample.locale+'/'))
 let release!:()=>void,held=0
 const gate=new Promise<void>(resolve=>{release=resolve})
 await page.route('**/assets/'+sample.chunk+'-*.js',async route=>{held++;await gate;await route.continue()})
 try{
  await logo.click()
  await expect.poll(()=>held).toBeGreaterThan(0)
  const main=page.getByRole('main')
  await expect(main).toHaveCount(1)
  await expect(main).toContainText(sample.loading)
  await expect(main).toBeFocused()
 }finally{release()}
 await expect(page.getByRole('main')).toHaveCount(1)
 await expect(page.getByRole('main').getByRole('heading',{level:1,name:sample.heading,exact:true})).toBeVisible()
 await expect(page.getByRole('main')).toBeFocused()
 await expect.poll(()=>page.evaluate(()=>scrollY)).toBe(0)
})
