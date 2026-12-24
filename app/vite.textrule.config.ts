import {mergeConfig} from 'vite'
import config from './vite.config.ts'
// Dev-only harness. The regular production build has no entry for this page.
export default mergeConfig(config,{base:'/',publicDir:'dist'})
