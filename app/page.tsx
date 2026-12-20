"use client";
import dynamic from "next/dynamic";

// localStorage·IndexedDB만 쓰므로 서버 렌더링 없이 브라우저에서만 그린다.
const App = dynamic(() => import("@/components/App"), { ssr: false });
const LangGate = dynamic(() => import("@/components/LangGate").then((m) => m.LangGate), { ssr: false });

export default function Page() {
  return <LangGate><App /></LangGate>;
}
