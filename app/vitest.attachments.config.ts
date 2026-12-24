import {defineConfig} from 'vitest/config'
export default defineConfig({test:{environment:'node',include:['prototypes/pdf-attachments/attachments.spec.ts']},cacheDir:'.attachment-test-cache'})
