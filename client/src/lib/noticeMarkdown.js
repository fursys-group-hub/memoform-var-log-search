// 공지 상세 본문 마크다운 렌더러 - 작성·수정 화면의 [본문 미리보기]와 상세 페이지가 이 함수 하나를
// 그대로 같이 쓴다(요청사항: "같은 렌더러를 사용"). 제목·굵게·목록·링크·GFM 표를 지원하고,
// marked의 breaks:true로 기존(마크다운 없이 줄글로 쓰던) 공지의 줄바꿈도 그대로 유지한다.
//
// 보안: marked는 원문에 섞인 원시 HTML(<script> 등)을 그대로 통과시키므로, 반드시 DOMPurify로
// 한 번 더 걸러낸 뒤에만 dangerouslySetInnerHTML에 넘긴다 - 이 함수 밖에서 marked.parse를
// 직접 쓰지 않는다(그러면 이 보안 처리를 건너뛰게 됨).
import { marked } from 'marked';
import DOMPurify from 'dompurify';

function escapeHtml(s) {
  return String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

const renderer = new marked.Renderer();
// 이미지는 https 링크만 삽입하고(요청사항), 그 외(http 등)는 이미지 태그를 만들지 않고 대체 텍스트만 남긴다.
renderer.image = (href, title, text) => {
  if (!/^https:\/\//i.test(href || '')) return escapeHtml(text);
  return `<img src="${href}" alt="${escapeHtml(text)}" title="${escapeHtml(title)}" loading="lazy">`;
};

marked.setOptions({ gfm: true, breaks: true, renderer });

// DOMPurify 기본 허용 목록에 맡기되, 스크립트 실행 경로(onclick 등 on* 속성, javascript: URL 등)는
// 기본 정책으로 이미 제거된다. 표/이미지에 필요한 태그·속성만 명시적으로 허용 목록에 둔다.
const PURIFY_CONFIG = {
  ALLOWED_TAGS: [
    'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'p', 'br', 'hr',
    'strong', 'em', 'del', 'a', 'ul', 'ol', 'li',
    'table', 'thead', 'tbody', 'tr', 'th', 'td',
    'blockquote', 'code', 'pre', 'img',
  ],
  ALLOWED_ATTR: ['href', 'title', 'alt', 'src', 'loading', 'target', 'rel'],
};

export function renderNoticeMarkdown(raw) {
  if (!raw) return '';
  const html = marked.parse(raw);
  return DOMPurify.sanitize(html, PURIFY_CONFIG);
}
