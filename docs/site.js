const reduced = matchMedia('(prefers-reduced-motion: reduce)')
const strip = document.querySelector('.strip')
if (!reduced.matches && strip) {
  const enter = new IntersectionObserver((entries) => {
    for (const entry of entries)
      if (entry.isIntersecting) {
        entry.target.classList.remove('wait')
        enter.unobserve(entry.target)
      }
  })
  document.querySelectorAll('.fade').forEach((el) => {
    el.classList.add('wait')
    enter.observe(el)
  })
  addEventListener(
    'scroll',
    () => strip.style.setProperty('--offset', -Math.min(450, scrollY * 0.35) + 'px'),
    { passive: true },
  )
}
document.querySelectorAll('.copy').forEach(
  (el) =>
    (el.onclick = async () => {
      const code = el.closest('.terminal').querySelector('code')
      try {
        await navigator.clipboard.writeText(code.textContent)
        el.textContent = 'Copied ✓'
      } catch {
        const sel = getSelection()
        sel.selectAllChildren(code)
        el.textContent = 'Selected'
      }
      setTimeout(() => (el.textContent = 'Copy'), 1500)
    }),
)
if ('serviceWorker' in navigator) navigator.serviceWorker.register('./sw.js').catch(() => {})
