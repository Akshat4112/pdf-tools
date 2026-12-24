import {defineConfig} from 'vite'
import react from '@vitejs/plugin-react'
export default defineConfig({base:'/',server:{hmr:false},plugins:[react()],publicDir:'overlay-assets',cacheDir:'.overlay-dev-cache'})
