// 로컬 API는 이 앱 화면에서 보낸 요청만 받는다: 다른 사이트의 페이지가 127.0.0.1로 보낸 요청(CSRF)은 막는다
import { NextResponse, type NextRequest } from "next/server";

export function proxy(req: NextRequest) {
  if (req.headers.get("sec-fetch-site") === "cross-site") return NextResponse.json({ error: "다른 사이트에서 온 요청은 받지 않아요" }, { status: 403 });
  return NextResponse.next();
}

export const config = { matcher: "/api/:path*" };
