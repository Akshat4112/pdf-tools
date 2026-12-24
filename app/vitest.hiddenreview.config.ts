import {defineConfig} from 'vitest/config'
export default defineConfig({test:{environment:'node',include:['prototypes/hidden-data-review/inventory.spec.ts']},cacheDir:'.hidden-review-test-cache'})
