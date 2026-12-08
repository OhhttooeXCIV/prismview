// Reusable Native <dialog> Confirm & Prompt Controller (Zero-Dependency, Modern Web Guidance Compliant)
// Designed as a Sankofa Digital reusable primitive:
// - Uses native <dialog> + <form method="dialog"> (automatic IME-safe Enter submit, Esc, focus return, top-layer inertness)
// - Always resets dialog.returnValue = "" after reading so stale values never leak across invocations
// - Serializes concurrent/chained prompts (e.g., Enter PIN -> Confirm PIN) cleanly via a promise queue

export function normalizeDialogOptions(mode, opts = {}) {
  const isPrompt = mode === "prompt";
  return {
    mode: isPrompt ? "prompt" : "confirm",
    title: String(opts.title || (isPrompt ? "Enter Value" : "Please Confirm")),
    message: String(opts.message || ""),
    placeholder: String(opts.placeholder || ""),
    defaultValue: opts.defaultValue != null ? String(opts.defaultValue) : "",
    inputType: opts.inputType || "text",
    inputMode: opts.inputMode || "",
    maxLength: Number.isFinite(opts.maxLength) && opts.maxLength > 0 ? opts.maxLength : null,
    autocomplete: opts.autocomplete || "off",
    confirmLabel: String(opts.confirmLabel || (isPrompt ? "Continue" : "Confirm")),
    cancelLabel: String(opts.cancelLabel || "Cancel"),
    danger: !!opts.danger
  };
}

export function createNativeDialogController(els) {
  const { dialog, form, titleEl, messageEl, inputWrap, inputEl, cancelBtn, confirmBtn } = els;
  let active = null;

  function openAndWait(mode, opts) {
    const cfg = normalizeDialogOptions(mode, opts);

    const run = () => new Promise((resolve) => {
      if (dialog.open) dialog.close("");
      dialog.returnValue = "";

      titleEl.textContent = cfg.title;
      messageEl.textContent = cfg.message;
      messageEl.hidden = !cfg.message;

      cancelBtn.textContent = cfg.cancelLabel;
      confirmBtn.textContent = cfg.confirmLabel;
      confirmBtn.classList.toggle("danger", cfg.danger);
      confirmBtn.classList.toggle("primary", !cfg.danger);

      const isPrompt = cfg.mode === "prompt";
      inputWrap.hidden = !isPrompt;
      inputEl.disabled = !isPrompt;

      if (isPrompt) {
        inputEl.type = cfg.inputType;
        if (cfg.inputMode) inputEl.setAttribute("inputmode", cfg.inputMode);
        else inputEl.removeAttribute("inputmode");
        if (cfg.maxLength) inputEl.maxLength = cfg.maxLength;
        else inputEl.removeAttribute("maxlength");
        inputEl.placeholder = cfg.placeholder;
        inputEl.autocomplete = cfg.autocomplete;
        inputEl.value = cfg.defaultValue;
      } else {
        inputEl.value = "";
      }

      const onClose = () => {
        const result = dialog.returnValue;
        // Mandatory per Modern Web Guidance: always clear returnValue so Esc/backdrop cannot reuse stale state
        dialog.returnValue = "";
        if (isPrompt) {
          resolve(result === "confirm" ? inputEl.value : null);
        } else {
          resolve(result === "confirm");
        }
      };

      dialog.addEventListener("close", onClose, { once: true });
      dialog.showModal();

      // Place initial focus on input for prompts, or on safe Cancel action for warnings/confirmations
      if (isPrompt) {
        inputEl.focus();
        if (cfg.defaultValue && cfg.inputType !== "password") {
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
    cancelBtn.addEventListener("click", () => {
      if (dialog.open) dialog.close("cancel");
    });
  }

  // Keep form submission returning "confirm" cleanly on Enter inside input
  if (form) {
    form.addEventListener("submit", () => {
      if (!dialog.returnValue) dialog.returnValue = "confirm";
    });
  }

  return {
    confirm: (opts) => openAndWait("confirm", opts),
    prompt: (opts) => openAndWait("prompt", opts)
  };
}
