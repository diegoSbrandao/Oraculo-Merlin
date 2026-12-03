'use strict';
(() => {
  let active = false;
  window.oraculoReview = (draft, kind) => new Promise(resolve => {
    if (active) { resolve(null); return; }
    active = true;
    const dialog = document.createElement('dialog'); dialog.className = 'context-review';
    const heading = document.createElement('h2'); heading.id = 'contextReviewTitle'; heading.textContent = 'Revise o contexto antes de ' + (kind === 'analysis' ? 'enviar ao modelo' : 'gerar o handoff');
    dialog.setAttribute('aria-labelledby', heading.id);
    const help = document.createElement('p'); help.textContent = (draft.redactions || 0) + ' ocorrência(s) ocultada(s) automaticamente. A detecção é parcial: remova segredos, dados pessoais e instruções que não deseja transferir. Nada foi enviado ainda.';
    const textarea = document.createElement('textarea'); textarea.id = 'contextReviewText'; textarea.setAttribute('aria-label', 'Contexto revisado'); textarea.spellcheck = false; textarea.value = draft.text;
    const footer = document.createElement('div'), cancel = document.createElement('button'), confirm = document.createElement('button');
    cancel.type = confirm.type = 'button'; cancel.textContent = 'Cancelar'; confirm.textContent = 'Confirmar contexto revisado'; confirm.id = 'contextReviewConfirm';
    let finished = false;
    const finish = value => { if (finished) return; finished = true; active = false; dialog.close(); dialog.remove(); document.removeEventListener('keydown', isolate, true); resolve(value); };
    const isolate = event => { if (dialog.open) event.stopImmediatePropagation(); };
    document.addEventListener('keydown', isolate, true);
    cancel.addEventListener('click', () => finish(null));
    confirm.addEventListener('click', () => { if (textarea.value.trim()) finish({ draftId: draft.draftId, text: textarea.value }); else textarea.focus(); });
    dialog.addEventListener('cancel', event => { event.preventDefault(); finish(null); });
    footer.append(cancel, confirm); dialog.append(heading, help, textarea, footer); document.body.append(dialog); dialog.showModal(); textarea.focus();
  });
})();
