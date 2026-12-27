
export function initTypewriter(
  elementId: string,
  messages: string[],
  typingMs = 50,
  erasingMs = 22,
  pauseMs = 2200,
) {
  const el = document.getElementById(elementId);
  if (!el || messages.length === 0) return;

  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
    el.textContent = messages[0];
    return;
  }

  let mi = 0;
  let ci = 0;
  let timer: ReturnType<typeof setTimeout> | null = null;

  function type() {
    if (!el?.isConnected) return; // the page changed to one without it
    const cur = messages[mi];
    if (ci < cur.length) {
      ci++;
      el.textContent = cur.slice(0, ci);
      timer = setTimeout(type, typingMs + Math.random() * 20);
    } else {
      timer = setTimeout(erase, pauseMs);
    }
  }

  function erase() {
    if (!el?.isConnected) return;
    if (ci > 0) {
      ci--;
      el.textContent = (el.textContent ?? '').slice(0, ci);
      timer = setTimeout(erase, erasingMs);
    } else {
      mi = (mi + 1) % messages.length;
      timer = setTimeout(type, 400);
    }
  }

  timer = setTimeout(type, 800);
}
