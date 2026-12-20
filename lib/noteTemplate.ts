/** 정리본 양식: 사용자가 준 '데이터베이스 필기본'의 모양을 따른다. Claude는 아래 클래스만 써서 본문을 만든다. */
export const NOTE_STYLE_GUIDE = `
# 정리본 양식 (기본값: 내 지시사항이 있으면 그쪽이 우선)
결과물은 body.html 파일에 HTML 조각(<body> 안쪽 내용만)으로 쓴다. <html>/<head>/<style>은 쓰지 않는다. 아래 태그·클래스만 쓴다.

- 표지: <header class="cover"><p class="course">과목 코드·과목명·학기</p><h1>과목명 필기본</h1><p class="range">다루는 범위(장 이름들)</p></header>
  바로 뒤에 펜 색 범례 박스: <div class="box legend">…</div> 와 목차 <ol class="toc">…</ol>
- 장(chapter): <section class="chapter"><h1>Ch13. Data Storage Structure</h1><p class="sub">핵심 키워드 · 키워드</p> … </section>
- 절: <h2>13.1 File Organization</h2>   소주제: <h3>■ Heap File Organization</h3>
- 본문은 짧은 bullet(<ul><li>) 위주. 전공 용어는 영어 그대로(번역 금지), 설명은 한국어. 중요한 단어는 <b>.
- 박스 (펜 색 범례와 같은 의미):
  <div class="box def"><p class="t">정의 제목</p>…</div>        파랑 = 정의
  <div class="box exam"><p class="t">★★★ 시험 핵심 제목</p>…</div>  빨강 = 시험/중요 (★★★ 시험 핵심, ★★ 중요)
  <div class="box ex"><p class="t">예제 — …</p>…</div>           초록 = 예시·풀이 (값을 직접 대입한 풀이)
  <div class="box warn"><p class="t">⚠️ 주의</p>…</div>          주황 = 실수 포인트
  <div class="box link"><p class="t">💡 개념 연결</p>…</div>     초록 점선 = 다른 장과의 연결
- 글자 색: <span class="r">빨강 강조</span> <span class="b">파랑 용어</span> <span class="g">초록 예시</span>
- 비교는 <table>(첫 행 <th>). 코드·SQL·의사코드는 <pre>.
- 슬라이드의 그림·도표는 아래 "그림 넣기" 규칙대로 figure로 넣고, 그림이 말하는 핵심은 옆에 표·단계 목록·의사코드로도 정리한다.
- 강의 전사본에서 교수님이 "시험에 나온다/중요하다/헷갈린다"고 한 부분은 ★★★ 박스로, 교수님이 든 예시와 비유는 그대로 살린다.
- "왜 그런가"를 꼭 설명한다 (예: 왜 option 3이 좋은가, 왜 방향이 반대인가).
- 마지막 장: <section class="chapter"><h1>최종 정리</h1><p class="sub">비교표 & 핵심 체크리스트</p> 비교표들 + <ol class="check">핵심 체크리스트</ol></section>
- 자료에 없는 내용을 지어내지 않는다. 자료가 애매하면 <span class="r">(자료 확인 필요)</span>로 표시한다.
`;

const CSS = `
@page{size:A4;margin:14mm 12mm}
*{box-sizing:border-box}
body{margin:0;font-family:"Pretendard Variable",Pretendard,-apple-system,"Apple SD Gothic Neo","Noto Sans KR",sans-serif;color:#1f1f1f;line-height:1.65;font-size:14.5px;
background-color:#fcfcfb;background-image:linear-gradient(#e7ecf4 1px,transparent 1px),linear-gradient(90deg,#e7ecf4 1px,transparent 1px);background-size:22px 22px}
main{max-width:860px;margin:0 auto;padding:40px 36px 80px}
.cover{padding:120px 0 24px}.cover .course{color:#555;font-size:17px;margin:0}.cover h1{color:#6a3fc6;font-size:42px;margin:6px 0 14px}.cover .range{color:#555;font-size:17px}
.toc{font-size:15px}
section.chapter{break-before:page;padding-top:8px}
section.chapter>h1{color:#6a3fc6;font-size:32px;margin:0}
section.chapter>.sub{color:#777;margin:2px 0 18px;padding-bottom:8px;border-bottom:3px solid #6a3fc6}
h2{background:#e8e4f3;border-left:6px solid #6a3fc6;padding:6px 14px;font-size:20px;margin:28px 0 12px}
h3{color:#6a3fc6;font-size:17px;margin:22px 0 8px}
ul,ol{padding-left:22px}li{margin:3px 0}
.box{border:1.5px solid;border-radius:6px;padding:10px 16px;margin:14px 0;background:#fff}
.box .t{font-weight:700;margin:0 0 4px}
.def{border-color:#2f6fd0;background:#eef4fd}.def .t{color:#2f6fd0}
.exam{border-color:#d93a3a;background:#fdf0f0}.exam .t{color:#d93a3a}
.ex{border-color:#c9cfc4;background:#fbfcf8}.ex .t{color:#2e7d32}.ex{color:#2e7d32}
.warn{border-color:#ef7d1a;background:#fff6ec}.warn .t{color:#ef7d1a}
.link{border:2px dashed #2e7d32;background:#f3faf1}.link .t{color:#2e7d32}
.legend{border-color:#bbb}
.r{color:#d93a3a;font-weight:700}.b{color:#2f6fd0;font-weight:700}.g{color:#2e7d32}
table{border-collapse:collapse;margin:12px auto;background:#fff;font-size:14px}
th,td{border:1.5px solid #555;padding:6px 10px;vertical-align:top}th{background:#e8e4f3}
pre{background:#f6f6f4;border:1px solid #ddd;border-radius:6px;padding:10px 14px;font-size:13px;overflow-x:auto;white-space:pre-wrap}
code{background:#f0f0ee;border-radius:4px;padding:0 4px;font-size:13px}
.check li{margin:6px 0}
figure.slide{margin:16px auto;padding:10px;background:#fff;border:1.5px solid #e3e0ea;border-radius:8px;break-inside:avoid;text-align:center}
figure.slide img{max-width:100%;max-height:420px;border-radius:4px}
figure.slide figcaption{margin-top:6px;font-size:13.5px;color:#444;text-align:left}
figure.slide .src{margin:2px 0 0;font-size:11.5px;color:#999;text-align:right}
@media print{body{background-size:22px 22px;-webkit-print-color-adjust:exact;print-color-adjust:exact}main{padding:0}}
`;

export const noteDocument = (title: string, body: string) =>
  `<!doctype html><html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title.replace(/</g, "&lt;")}</title><style>${CSS}</style></head><body><main>${body}</main></body></html>`;
