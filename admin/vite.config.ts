import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react";

/**
 * The URL path the panel is served from, e.g. "/admin/".
 *
 * Production keeps the real one OUT of this repository, which is public: it is
 * PANEL_PATH in the server's admin/.env (never committed), and the live nginx
 * config uses the same path. Unset = "/admin/" (development, first install).
 *
 * It must be decided at build time: every asset URL Vite emits carries it
 * (without it index.html asks for /assets/*.js, nginx has nothing there, and
 * the page renders blank), and it becomes import.meta.env.BASE_URL, which the
 * router reads as its basename — so one value moves both assets and routes.
 */
function panelBase(raw: string | undefined): string {
  const name = (raw ?? "").trim().replace(/^\/+|\/+$/g, "");
  if (name === "") return "/admin/";
  // One path segment, nothing nginx or a URL would need escaped. 8+ chars so
  // the obvious guesses (panel, gestion, admin…) are not even accepted — and
  // so it can never collide with nginx's other paths (api, legal, static).
  if (!/^[A-Za-z0-9_-]{8,64}$/.test(name)) {
    // No example name in this message on purpose: this file is public, and
    // a copied example would be the one path that is not secret.
    throw new Error(
      `PANEL_PATH in admin/.env must be 8 to 64 letters, digits, "-" or "_" ` +
        `(one word, no slashes inside): a word of your own plus random characters`,
    );
  }
  return `/${name}/`;
}

export default defineConfig(({ mode }) => {
  // Only PANEL_* is read here; nothing without the VITE_ prefix ever reaches
  // the browser bundle (the path itself does, as BASE_URL — unavoidably).
  const env = loadEnv(mode, ".", "PANEL_");
  return {
    plugins: [react()],
    base: panelBase(env.PANEL_PATH),
  };
});
