/**
 * Sankofa Digital — Reusable Native <dialog> Confirm & Prompt Controller
 * Zero-dependency, framework-agnostic ES module (Modern Web Guidance compliant).
 *
 * - Uses native <dialog closedby="any"> + <form method="dialog"> for automatic
 *   IME-safe Enter submit, Esc/back-gesture close, top-layer inertness, and focus return.
 * - Always clears dialog.returnValue = "" after close so stale values never leak.
 * - Opens synchronously on the first call to preserve user-activation context, and
 *   serializes chained/concurrent prompts (e.g. Enter PIN -> Confirm PIN) cleanly.
 */

export function normalizeDialogOptions(mode, opts = {}) {
  const isPrompt = mode === 'prompt';
  return {
    mode: isPrompt ? 'prompt' : 'confirm',
    title: String(opts.title || (isPrompt ? 'Enter Value' : 'Please Confirm')),
    message: String(opts.message || ''),
    placeholder: String(opts.placeholder || ''),
    defaultValue: opts.defaultValue != null ? String(opts.defaultValue) : '',
    inputType: opts.inputType || 'text',
    inputMode: opts.inputMode || '',
    maxLength: Number.isFinite(opts.maxLength) && opts.maxLength > 0 ? opts.maxLength : null,
    autocomplete: opts.autocomplete || 'off',
    confirmLabel: String(opts.confirmLabel || (isPrompt ? 'Continue' : 'Confirm')),
    cancelLabel: String(opts.cancelLabel || 'Cancel'),
    danger: !!opts.danger,
  };
}

export function createNativeDialogController(els) {
  const { dialog, form, titleEl, messageEl, inputWrap, inputEl, cancelBtn, confirmBtn } = els;
  let active = null;

  function openAndWait(mode, opts) {
    const cfg = normalizeDialogOptions(mode, opts);

    const run = () => new Promise((resolve) => {
      if (dialog.open) dialog.close('');
      dialog.returnValue = '';

      titleEl.textContent = cfg.title;
      messageEl.textContent = cfg.message;
      messageEl.hidden = !cfg.message;

      cancelBtn.textContent = cfg.cancelLabel;
      confirmBtn.textContent = cfg.confirmLabel;
      confirmBtn.classList.toggle('danger', cfg.danger);
      confirmBtn.classList.toggle('primary', !cfg.danger);

      const isPrompt = cfg.mode === 'prompt';
      inputWrap.hidden = !isPrompt;
      inputEl.disabled = !isPrompt;

      if (isPrompt) {
        inputEl.type = cfg.inputType;
        if (cfg.inputMode) inputEl.setAttribute('inputmode', cfg.inputMode);
        else inputEl.removeAttribute('inputmode');
        if (cfg.maxLength) inputEl.maxLength = cfg.maxLength;
        else inputEl.removeAttribute('maxlength');
        inputEl.placeholder = cfg.placeholder;
        inputEl.autocomplete = cfg.autocomplete;
        inputEl.value = cfg.defaultValue;
      } else {
        inputEl.value = '';
      }

      const onClose = () => {
        const result = dialog.returnValue;
        // Mandatory per Modern Web Guidance: clear returnValue so Esc/backdrop cannot leak prior choice
        dialog.returnValue = '';
        if (isPrompt) {
          resolve(result === 'confirm' ? inputEl.value : null);
        } else {
          resolve(result === 'confirm');
        }
      };

      dialog.addEventListener('close', onClose, { once: true });
      dialog.showModal();

      if (isPrompt) {
        inputEl.focus();
        if (cfg.defaultValue && cfg.inputType !== 'password') {
          try { inputEl.select(); } catch {}
        }
      } else {
        cancelBtn.focus();
      }
    });

    const next = active ? active.then(run, run) : run();
    const tail = next.finally(() => {
      if (active === tail) active = null;
    });
    active = tail;
    return next;
  }

  if (cancelBtn) {
    cancelBtn.addEventListener('click', () => {
      if (dialog.open) dialog.close('cancel');
    });
  }

  if (form) {
    form.addEventListener('submit', () => {
      if (!dialog.returnValue) dialog.returnValue = 'confirm';
    });
  }

  return {
    confirm: (opts) => openAndWait('confirm', opts),
    prompt: (opts) => openAndWait('prompt', opts),
  };
}

/**
 * Progressive-enhancement light-dismiss fallback for browsers lacking <dialog closedby="any">.
 * Requires both pointerdown and pointerup outside the dialog bounding rect so text-selection
 * drags ending on the backdrop do not accidentally dismiss the modal.
 */
export function installDialogClosedByFallback(root = typeof document !== 'undefined' ? document : null) {
  if (!root || typeof HTMLDialogElement === 'undefined') return false;
  if ('closedBy' in HTMLDialogElement.prototype) return false;

  const isOutside = (event, dlg) => {
    const r = dlg.getBoundingClientRect();
    return event.clientX < r.left || event.clientX > r.right || event.clientY < r.top || event.clientY > r.bottom;
  };

  for (const dlg of root.querySelectorAll('dialog[closedby="any"]')) {
    if (dlg.dataset.sankofaClosedByWired) continue;
    dlg.dataset.sankofaClosedByWired = '1';
    let pressedOutside = false;
    dlg.addEventListener('pointerdown', (e) => { pressedOutside = isOutside(e, dlg); });
    dlg.addEventListener('pointerup', (e) => {
      if (pressedOutside && isOutside(e, dlg)) dlg.close();
    });
  }
  return true;
}

/**
 * Zero-dependency fallback for declarative HTML `commandfor`/`command` buttons on browsers
 * lacking native Invoker Commands API (`commandForElement` on HTMLButtonElement.prototype).
 */
export function installInvokerCommandsFallback(root = typeof document !== 'undefined' ? document : null) {
  if (!root || typeof HTMLButtonElement === 'undefined') return false;
  if ('commandForElement' in HTMLButtonElement.prototype) return false;
  if (root.__sankofaInvokersInstalled) return false;
  root.__sankofaInvokersInstalled = true;

  root.addEventListener('click', (event) => {
    const btn = event.target?.closest?.('button[commandfor][command]');
    if (!btn) return;
    const target = root.getElementById?.(btn.getAttribute('commandfor'));
    if (!target || typeof HTMLDialogElement === 'undefined' || !(target instanceof HTMLDialogElement)) return;
    const cmd = btn.getAttribute('command');
    if (cmd === 'show-modal' && !target.open) target.showModal();
    else if (cmd === 'close' && target.open) target.close();
  });
  return true;
}
