import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  /* config options here */
  cacheComponents: true,
  serverExternalPackages: ["pdfjs-dist", "@napi-rs/canvas"], // PDF 글자 뽑기 (Codex용): 번들하지 않고 node에서 바로 쓴다
  devIndicators: false, // 왼쪽 아래 배지가 사이드바 버튼을 가린다
  partialPrefetching: true,
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
