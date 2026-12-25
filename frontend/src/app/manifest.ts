import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "BhashaSetu AI",
    short_name: "BhashaSetu",
    description:
      "Offline-first Hindi–English code-mixed STEM study bundles, Opus audio explainers, and grounded Socratic tutoring.",
    start_url: "/",
    scope: "/",
    display: "standalone",
    background_color: "#fcfcfb",
    theme_color: "#0f766e",
    lang: "hi",
    orientation: "portrait-primary",
    categories: ["education", "books", "reference"],
    icons: [
      {
        src: "/icon-192.png",
        sizes: "192x192",
        type: "image/png",
        purpose: "any",
      },
      {
        src: "/icon-512.png",
        sizes: "512x512",
        type: "image/png",
        purpose: "any",
      },
      {
        src: "/icon-maskable-512.png",
        sizes: "512x512",
        type: "image/png",
        purpose: "maskable",
      },
      {
        src: "/icon.svg",
        sizes: "any",
        type: "image/svg+xml",
        purpose: "any",
      },
    ],
  };
}
