document.documentElement.classList.add('js');
// Runs before first paint so a saved theme never flashes. The only stored value is "light" or "dark".
try {
  var t = localStorage.getItem('theme');
  if (t === 'light' || t === 'dark') document.documentElement.dataset.theme = t;
} catch (e) { /* storage blocked: follow the system setting */ }
