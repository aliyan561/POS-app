import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  build: {
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [
            { name: 'pdf', test: /node_modules[\\/](jspdf|fflate|fast-png|iobuffer|pako)[\\/]/ },
            { name: 'canvas', test: /node_modules[\\/]html2canvas[\\/]/ },
            { name: 'charts', test: /node_modules[\\/](recharts|recharts-scale|d3-[^/]+|victory-vendor)[\\/]/ },
            { name: 'supabase', test: /node_modules[\\/]@supabase[\\/]/ },
            { name: 'react', test: /node_modules[\\/](react|react-dom|scheduler)[\\/]/ },
          ],
        },
      },
    },
  },
})
