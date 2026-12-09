import type { PictureBook } from "../writing/picture-book";
import { escapeHtml, isSafeUrl } from "./html-export";

export interface EbookExportOptions {
  readonly lang?: string;
  /**
   * Maps a vault-relative image path to an embeddable URL. For a fully offline file return a
   * `data:image/...;base64` URL. Returning null omits the image. Remote URLs are always rejected.
   */
  readonly resolveImage?: (path: string) => string | null;
  /** BOOK-05: emit a nested table of contents (chapters → pages, nested by topic depth). */
  readonly toc?: boolean;
  /** Accessible label/heading for the contents (default "Contents"). */
  readonly tocLabel?: string;
  /** BOOK-05: optional cover page (HTML-escaped) shown before the first page. */
  readonly cover?: { readonly title: string; readonly subtitle?: string };
  /** BOOK-05: remember the reading position in localStorage (default true). Storage errors are ignored. */
  readonly rememberPosition?: boolean;
}

/** FNV-1a 32-bit hex hash; used as the reading-position storage key so no title text is stored as a key. */
export function bookPositionKey(title: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < title.length; i++) { h ^= title.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  return "vam-book-pos-" + h.toString(16).padStart(8, "0");
}

/** Nested contents: chapter entries hold their pages; pages nest by relative depth. Pure, escaped. */
export function renderEbookToc(book: PictureBook, label = "Contents"): string {
  if (!book.pages.length) return "";
  type Item = { label: string; href: string | null; depth: number; children: Item[] };
  const root: Item[] = [];
  let chapterItem: Item | null = null;
  let lastChapter: string | undefined;
  let stack: Item[] = [];
  book.pages.forEach((p, i) => {
    if (p.chapter !== undefined && p.chapter !== lastChapter) {
      chapterItem = { label: p.chapter, href: `#p${i + 1}`, depth: -1, children: [] };
      root.push(chapterItem);
      stack = [];
    } else if (p.chapter === undefined && lastChapter !== undefined) { chapterItem = null; stack = []; }
    lastChapter = p.chapter;
    const item: Item = { label: p.heading, href: `#p${i + 1}`, depth: p.depth, children: [] };
    while (stack.length && stack[stack.length - 1].depth >= p.depth) stack.pop();
    const parent = stack[stack.length - 1];
    (parent ? parent.children : chapterItem ? chapterItem.children : root).push(item);
    stack.push(item);
  });
  const list = (items: Item[]): string => `<ol>${items.map(it =>
    `<li><a href="${it.href}">${escapeHtml(it.label)}</a>${it.children.length ? list(it.children) : ""}</li>`).join("")}</ol>`;
  return `<nav class="vam-toc" aria-label="${escapeHtml(label)}"><h2>${escapeHtml(label)}</h2>${list(root)}</nav>`;
}

/** Offline-only: data:image URLs or relative paths; no http(s), no protocol-relative. */
function isOfflineUrl(url: string): boolean {
  return isSafeUrl(url) && !/^https?:/i.test(url.trim());
}

function paragraphs(text: string): string {
  return text.trim().split(/\n\s*\n/).filter(Boolean)
    .map(p => `<p>${escapeHtml(p.trim()).replace(/\n/g, "<br>")}</p>`).join("");
}

// Static inline script: no data is interpolated into it; it only reads the DOM.
const SCRIPT = `(function(){var m0=document.querySelector?document.querySelector('main'):null,K=m0&&m0.getAttribute('data-position-key'),p=[].slice.call(document.querySelectorAll('.vam-page')),i=0,n=document.getElementById('vam-pos'),
pv=document.getElementById('vam-prev'),nx=document.getElementById('vam-next');
function go(k){if(!p.length)return;i=Math.max(0,Math.min(p.length-1,k));p.forEach(function(e,j){e.hidden=j!==i;e.setAttribute('aria-hidden',j!==i?'true':'false')});
n.textContent=(i+1)+' / '+p.length;pv.disabled=i===0;nx.disabled=i===p.length-1;try{history.replaceState(null,'','#p'+(i+1))}catch(e){}if(K){try{localStorage.setItem(K,String(i))}catch(e){}}}
pv.addEventListener('click',function(){go(i-1)});nx.addEventListener('click',function(){go(i+1)});
document.addEventListener('keydown',function(e){if(e.key==='ArrowRight'||e.key==='PageDown'||e.key===' '){e.preventDefault();go(i+1)}
else if(e.key==='ArrowLeft'||e.key==='PageUp'){e.preventDefault();go(i-1)}else if(e.key==='Home'){go(0)}else if(e.key==='End'){go(p.length-1)}});
function h(){var m=/^#p(\\d+)$/.exec(location.hash);return m?parseInt(m[1],10)-1:-1}
function saved(){if(!K)return -1;try{var v=parseInt(localStorage.getItem(K)||'',10);return isNaN(v)?-1:v}catch(e){return -1}}
if(typeof window!=='undefined')window.addEventListener('hashchange',function(){var k=h();if(k>=0&&k!==i)go(k)});var s0=h();go(Math.max(0,s0>=0?s0:saved()))})();`;

/**
 * Renders a picture book as a single self-contained HTML ebook with page-turn navigation
 * (buttons and keyboard). No external resources are referenced; CSP forbids network access.
 * Without scripts every page stays visible, so the file degrades to a readable document.
 */
export function exportEbookHtml(book: PictureBook, options: EbookExportOptions = {}): string {
  const resolve = options.resolveImage ?? (() => null);
  const title = escapeHtml(book.title);
  const lang = escapeHtml(options.lang ?? "en");
  let lastChapter: string | undefined;
  const pages = book.pages.map((p, i) => {
    let img = "";
    if (p.image) {
      const url = resolve(p.image.path);
      if (url !== null && isOfflineUrl(url)) img = `<figure><img src="${escapeHtml(url)}" alt="${escapeHtml(p.image.alt)}"></figure>`;
    }
    const chapter = p.chapter !== undefined && p.chapter !== lastChapter ? `<p class="vam-chapter">${escapeHtml(p.chapter)}</p>` : "";
    lastChapter = p.chapter;
    return `<section class="vam-page" id="p${i + 1}" data-topic-id="${escapeHtml(p.topicId)}" aria-label="${i + 1} / ${book.pages.length}">
${chapter}<h2>${escapeHtml(p.heading)}</h2>${img}${paragraphs(p.text)}
</section>`;
  }).join("\n");
  const cover = options.cover && typeof options.cover.title === "string" && options.cover.title.trim()
    ? `<section class="vam-cover"><h1>${escapeHtml(options.cover.title)}</h1>${options.cover.subtitle ? `<p class="vam-subtitle">${escapeHtml(options.cover.subtitle)}</p>` : ""}</section>\n`
    : "";
  const posKey = options.rememberPosition === false ? "" : ` data-position-key="${bookPositionKey(book.title)}"`;
  return `<!DOCTYPE html>
<html lang="${lang}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data: 'self'; style-src 'unsafe-inline'; script-src 'unsafe-inline'">
<title>${title}</title>
<style>body{font-family:system-ui,sans-serif;max-width:48rem;margin:0 auto;padding:1rem;line-height:1.6}
.vam-page{min-height:60vh;padding:1rem 0;border-bottom:1px solid #ccc}figure{margin:1rem 0}img{max-width:100%;height:auto}
.vam-chapter{text-transform:uppercase;letter-spacing:.05em;color:#666;margin:0}
nav{position:sticky;bottom:0;display:flex;gap:1rem;justify-content:center;align-items:center;padding:.5rem;background:Canvas}
button{font-size:1rem;padding:.4rem 1rem}@media print{nav{display:none}.vam-page{display:block!important;break-after:page}}</style>
</head>
<body>
${cover}<header><h1>${title}</h1></header>
${options.toc ? renderEbookToc(book, options.tocLabel) : ""}
<main data-map-id="${escapeHtml(book.mapId)}"${posKey}>
${pages}
</main>
<nav aria-label="Pages"><button type="button" id="vam-prev" aria-label="Previous page">&larr;</button><span id="vam-pos" aria-live="polite"></span><button type="button" id="vam-next" aria-label="Next page">&rarr;</button></nav>
<script>${SCRIPT}</script>
</body>
</html>
`;
}
