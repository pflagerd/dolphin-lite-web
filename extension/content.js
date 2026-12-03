// dolphin-lite-web extension: content script on the pages listed under
// "content_scripts" in manifest.json (your local pages).
//
// A click on <a href="dolphin-lite-web:..."> or <a href="web+dlw:..."> is
// taken over here and handed to the background worker, which opens the
// directory as a tab (or, with ?window in the link, as a separate
// dolphin-lite-web window). Chrome then never sees the link, so it does not
// ask "Open xdg-open?", and web+dlw: links work on these pages even when
// Chrome has no web+dlw: handler registered (setup.html not done, or its
// prompt was dismissed). On other pages, web+dlw: needs that handler.
// Ctrl/Shift/middle clicks are taken over too (they would otherwise go to
// xdg-open as well).
function onClick(e) {
  if (e.defaultPrevented || (e.button !== 0 && e.button !== 1)) return;
  const a = e.target instanceof Element && e.target.closest('a[href]');
  if (!a) return;
  const href = a.getAttribute('href');
  if (!/^(dolphin-lite-web|web\+dlw):/i.test(href)) return;
  e.preventDefault();
  e.stopPropagation();
  chrome.runtime.sendMessage({ link: href });
}
document.addEventListener('click', onClick, true);
document.addEventListener('auxclick', onClick, true);
