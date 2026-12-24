import {mergeConfig} from 'vite'
import config from './vite.config.ts'
// Dev-only harness; production build has no entry for the poster prototype.
export default mergeConfig(config,{base:'/',publicDir:'dist'})
