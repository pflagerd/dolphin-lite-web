// dolphin-lite-web extension: content script on the pages listed under
// "content_scripts" in manifest.json (your local pages).
//
// A click on <a href="dolphin-lite-web:..."> is taken over here and handed to
// the background worker, which opens the directory as a tab (or, with
// ?window in the link, as a separate dolphin-lite-web window). Chrome then
// never sees the link, so it does not ask "Open xdg-open?".
// Ctrl/Shift/middle clicks are taken over too (they would otherwise go to
// xdg-open as well).
function onClick(e) {
  if (e.defaultPrevented || (e.button !== 0 && e.button !== 1)) return;
  const a = e.target instanceof Element && e.target.closest('a[href]');
  if (!a) return;
  const href = a.getAttribute('href');
  if (!/^dolphin-lite-web:/i.test(href)) return;
  e.preventDefault();
  e.stopPropagation();
  chrome.runtime.sendMessage({ link: href });
}
document.addEventListener('click', onClick, true);
document.addEventListener('auxclick', onClick, true);
