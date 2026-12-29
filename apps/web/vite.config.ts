import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    port: 5174,
    // Em dev o Vite encaminha /api para a API local; o cookie de sessão fica no mesmo endereço.
    proxy: { "/api": { target: "http://127.0.0.1:3024", changeOrigin: true } },
  },
});
