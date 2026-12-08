'use strict';
const root = document.documentElement;
const toggle = document.getElementById('theme');
let theme = 'dark';
try { if (localStorage.getItem('erp-pages-theme') === 'light') theme = 'light'; } catch (_) {}
function applyTheme(value) {
  root.dataset.theme = value;
  if (toggle) {
    toggle.textContent = value === 'dark' ? 'Light mode' : 'Dark mode';
    toggle.setAttribute('aria-label', 'Switch to ' + (value === 'dark' ? 'light' : 'dark') + ' theme');
  }
}
applyTheme(theme);
if (toggle) toggle.addEventListener('click', () => {
  theme = root.dataset.theme === 'dark' ? 'light' : 'dark';
  applyTheme(theme);
  try { localStorage.setItem('erp-pages-theme', theme); } catch (_) {}
});
