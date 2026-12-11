import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// One page app: every path is index.html (vercel.json does the same in production).
export default defineConfig({ plugins: [react()] })
