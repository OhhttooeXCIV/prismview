import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { normalizeDialogOptions, createNativeDialogController } from "../src/nativeDialogs.js";

function createMockDialogElements() {
  const listeners = new Map();
  const makeClassList = () => {
    const set = new Set();
    return {
      toggle(cls, force) {
        if (force === undefined) {
          if (set.has(cls)) set.delete(cls);
          else set.add(cls);
        } else if (force) set.add(cls);
        else set.delete(cls);
      },
      has: (cls) => set.has(cls)
    };
  };

  const makeEl = () => {
    const attrs = new Map();
    const elListeners = new Map();
    return {
      textContent: "",
      hidden: false,
      disabled: false,
      value: "",
      type: "text",
      placeholder: "",
      autocomplete: "off",
      maxLength: -1,
      focused: false,
      selected: false,
      classList: makeClassList(),
      setAttribute(k, v) { attrs.set(k, String(v)); },
      getAttribute(k) { return attrs.get(k) ?? null; },
      removeAttribute(k) { attrs.delete(k); },
      focus() { this.focused = true; },
      select() { this.selected = true; },
      addEventListener(ev, fn) {
        if (!elListeners.has(ev)) elListeners.set(ev, []);
        elListeners.get(ev).push(fn);
      },
      click() {
        for (const fn of elListeners.get("click") || []) fn();
      }
    };
  };

  const dialog = {
    open: false,
    returnValue: "",
    addEventListener(ev, fn, opts) {
      if (!listeners.has(ev)) listeners.set(ev, []);
      listeners.get(ev).push({ fn, once: !!opts?.once });
    },
    showModal() {
      this.open = true;
    },
    close(val) {
      if (val !== undefined) this.returnValue = val;
      this.open = false;
      const list = listeners.get("close") || [];
      const remaining = [];
      for (const item of list) {
        if (!item.once) remaining.push(item);
        item.fn();
      }
      listeners.set("close", remaining);
    }
  };

  return {
    dialog,
    form: makeEl(),
    titleEl: makeEl(),
    messageEl: makeEl(),
    inputWrap: makeEl(),
    inputEl: makeEl(),
    cancelBtn: makeEl(),
    confirmBtn: makeEl()
  };
}

describe("nativeDialogs reusable <dialog> controller", () => {
  it("normalizes prompt and confirm options cleanly", () => {
    const p = normalizeDialogOptions("prompt", { title: "Set PIN", inputType: "password", inputMode: "numeric", maxLength: 8 });
    assert.equal(p.mode, "prompt");
    assert.equal(p.inputType, "password");
    assert.equal(p.inputMode, "numeric");
    assert.equal(p.maxLength, 8);
    assert.equal(p.confirmLabel, "Continue");

    const c = normalizeDialogOptions("confirm", { title: "Delete?", danger: true });
    assert.equal(c.mode, "confirm");
    assert.equal(c.danger, true);
    assert.equal(c.cancelLabel, "Cancel");
  });

  it("handles confirm accept, cancel, Esc dismiss, and always clears returnValue", async () => {
    const els = createMockDialogElements();
    const ctrl = createNativeDialogController(els);

    // Confirm accepted -> true, and focuses safe Cancel button initially
    const p1 = ctrl.confirm({ title: "Stream Video?", message: "200 MB file", danger: true });
    assert.equal(els.dialog.open, true);
    assert.equal(els.inputWrap.hidden, true);
    assert.equal(els.cancelBtn.focused, true);
    assert.equal(els.confirmBtn.classList.has("danger"), true);
    els.dialog.close("confirm");
    assert.equal(await p1, true);
    assert.equal(els.dialog.returnValue, "", "returnValue must reset after close");

    // Esc dismiss (empty returnValue) -> false
    const p2 = ctrl.confirm({ title: "Export ZIP?" });
    els.dialog.close("");
    assert.equal(await p2, false);
    assert.equal(els.dialog.returnValue, "");

    // Cancel button click -> false
    const p3 = ctrl.confirm({ title: "Another Confirm" });
    els.cancelBtn.click();
    assert.equal(await p3, false);
  });

  it("handles prompt values, masked PIN inputs, cancel -> null, and sequential queuing", async () => {
    const els = createMockDialogElements();
    const ctrl = createNativeDialogController(els);

    const p1 = ctrl.prompt({
      title: "Enter PIN",
      inputType: "password",
      inputMode: "numeric",
      maxLength: 8
    });
    const p2 = ctrl.prompt({
      title: "Confirm PIN",
      inputType: "password",
      inputMode: "numeric",
      maxLength: 8
    });

    // First prompt is active
    assert.equal(els.titleEl.textContent, "Enter PIN");
    assert.equal(els.inputWrap.hidden, false);
    assert.equal(els.inputEl.type, "password");
    assert.equal(els.inputEl.getAttribute("inputmode"), "numeric");
    els.inputEl.value = "4242";
    els.dialog.close("confirm");
    assert.equal(await p1, "4242");

    // Second queued prompt opens automatically once first closes
    await new Promise((r) => setTimeout(r, 0));
    assert.equal(els.dialog.open, true);
    assert.equal(els.titleEl.textContent, "Confirm PIN");
    els.cancelBtn.click();
    assert.equal(await p2, null);
  });
});
