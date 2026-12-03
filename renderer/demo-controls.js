'use strict';
document.querySelectorAll('[data-scenario]').forEach(button => button.addEventListener('click', () => {
  document.querySelectorAll('[data-scenario]').forEach(other => other.setAttribute('aria-pressed', String(other === button)));
  window.oraculoDemo.scenario(button.dataset.scenario);
}));
document.getElementById('demoReset').addEventListener('click', () => { localStorage.clear(); location.reload(); });
document.getElementById('demoPreviewClose').addEventListener('click', () => document.getElementById('demoPreview').close());
document.getElementById('demoExpand').addEventListener('click', () => window.oraculoApp.setLayout(window.oraculoApp.layout === 'expanded' ? 'compact' : 'expanded'));
document.querySelectorAll('a[href^="https:"]').forEach(link => link.addEventListener('click', event => {
  event.preventDefault(); document.getElementById('demoStatus').textContent = 'Link de referência: ' + link.href;
}));
window.oraculoApp.setLayout(window.innerWidth >= 1100 ? 'expanded' : 'compact');
window.oraculoDemo.scenario('normal');
