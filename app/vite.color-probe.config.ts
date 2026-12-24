import { mergeConfig } from 'vite'
import config from './vite.images.config'
// Separate optimizer cache from ordinary image-engine / Vite workflows.
export default mergeConfig(config,{cacheDir:'node_modules/.vite-color-probe'})
