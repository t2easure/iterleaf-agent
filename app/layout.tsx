import type { Metadata, Viewport } from "next";
import "katex/dist/katex.min.css";
import "./globals.css";

export const metadata: Metadata = {
  title: "Iterleaf",
  description: "공부할수록 나에게 맞춰지는 학습 공간",
};
export const viewport: Viewport = { width: "device-width", initialScale: 1, viewportFit: "cover" };

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="ko" suppressHydrationWarning>
      <head>
        {/* 언어는 브라우저(localStorage)에만 있어 서버는 모른다: 영어를 고른 사람은 열자마자 lang을 바꾼다 */}
        <script dangerouslySetInnerHTML={{ __html: `try{if(localStorage.getItem("iterleaf-lang")==="en")document.documentElement.lang="en"}catch(e){}` }} />
      </head>
      <body className="min-h-dvh">{children}</body>
    </html>
  );
}
