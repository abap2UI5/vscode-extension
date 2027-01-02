/**
 * HTML for the three tool pages that need no running app: the "Control
 * Properties" view (`propertyEditorHtml`), the static view preview
 * (`viewPreviewHtml`) and the app navigation map (`navMapHtml`). Imported
 * through `webview.ts`.
 */

import { BASE_CSS, escapeHtml } from "./webviewshared";

// ---------------------------------------------------------------------------
// Property editor (the "Control Properties" view)
// ---------------------------------------------------------------------------

/**
 * The skeleton of the property editor view. It renders nothing by itself -
 * the host posts the control under the cursor (`{type:'control', …}`) or the
 * reason there is none (`{type:'none'}`), and every edit goes back as a
 * message; the host owns the source, this form never does.
 */
export function propertyEditorHtml(nonce: string): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'nonce-${nonce}'; script-src 'nonce-${nonce}';">
<title>Control Properties</title>
<style nonce="${nonce}">
${BASE_CSS}
  body { padding: 8px 10px; overflow-y: auto; }
  .empty { opacity: 0.7; margin: 6px 0; }
  h2 {
    margin: 0 0 2px;
    font-size: 1.05em;
    font-weight: 600;
  }
  #title { cursor: pointer; }
  #title:hover { text-decoration: underline; }
  h3 {
    margin: 14px 0 6px;
    padding-top: 10px;
    font-size: 0.95em;
    font-weight: 600;
    border-top: 1px solid var(--vscode-panel-border, rgba(128,128,128,0.25));
  }
  .qname { opacity: 0.6; font-size: 0.86em; margin: 0 0 10px; word-break: break-all; }
  .rows { display: grid; grid-template-columns: minmax(70px, 38%) 1fr auto auto; gap: 4px 8px; align-items: center; }
  .rows label, .mono {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-family: var(--vscode-editor-font-family, monospace);
    font-size: 0.92em;
  }
  .rows label.deprecated { text-decoration: line-through; opacity: 0.7; }
  .rows label.newer, .newer { color: var(--vscode-editorWarning-foreground, #cca700); }
  input, select {
    font: inherit;
    min-width: 0;
    padding: 2px 6px;
    border-radius: 3px;
    color: var(--vscode-input-foreground);
    background: var(--vscode-input-background);
    border: 1px solid var(--vscode-input-border, transparent);
  }
  input:focus-visible, select:focus-visible {
    outline: 1px solid var(--vscode-focusBorder);
    outline-offset: -1px;
  }
  .expr {
    font-family: var(--vscode-editor-font-family, monospace);
    font-size: 0.9em;
    opacity: 0.75;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .expr.bound { opacity: 1; color: var(--vscode-textLink-foreground); }
  .spacer { width: 0; }
  button.remove, button.bind {
    padding: 2px 6px;
    opacity: 0.6;
  }
  button.bind.open, button.bind:hover { opacity: 1; color: var(--vscode-textLink-foreground); }
  button.remove:hover { opacity: 1; color: var(--vscode-editorError-foreground, #f85149); }
  .bindline { grid-column: 1 / -1; display: grid; grid-template-columns: minmax(70px, 38%) 1fr; gap: 4px 8px; margin-bottom: 4px; }
  .bindline .hint { opacity: 0.7; font-size: 0.86em; align-self: center; }
  .add {
    margin-top: 12px;
    padding-top: 10px;
    border-top: 1px solid var(--vscode-panel-border, rgba(128,128,128,0.25));
    display: grid;
    grid-template-columns: minmax(70px, 38%) 1fr auto auto;
    gap: 4px 8px;
  }
  .add .bindline { margin-bottom: 0; }
  .add button.primary, .events button, .children button {
    padding: 2px 10px;
    color: var(--vscode-button-foreground);
    background: var(--vscode-button-background);
  }
  .add button.primary:hover, .events button:hover, .children button:hover { background: var(--vscode-button-hoverBackground); }
  button:disabled, button:disabled:hover {
    opacity: 0.45;
    cursor: default;
    background: var(--vscode-button-secondaryBackground, var(--vscode-button-background));
  }
  .events { display: grid; grid-template-columns: minmax(70px, 38%) 1fr auto; gap: 4px 8px; align-items: center; }
  .children .aggs { display: grid; grid-template-columns: minmax(70px, 38%) 1fr; gap: 2px 8px; margin-bottom: 8px; }
  .children .addchild { display: grid; grid-template-columns: minmax(70px, 38%) 1fr auto; gap: 4px 8px; }
  .muted { opacity: 0.65; font-size: 0.86em; }
  .note { opacity: 0.75; font-size: 0.86em; margin: 6px 0 0; }
</style>
</head>
<body>
  <div id="root"><p class="empty">Place the cursor on an \`ele( )\` / \`tag( )\` builder call - its control's properties appear here. The Inspect button in the preview lands here too.</p></div>
<script nonce="${nonce}">
(function () {
  const vscodeApi = acquireVsCodeApi();
  const root = document.getElementById('root');
  let state = null;
  let queued = null;
  // which bind picker is open - a row's name, or '+' for the add row;
  // kept while the form shows the same control
  let openBind = null;
  let openFor = null;
  // the aggregation picked in the Children section, kept the same way
  let pickedAggregation = null;

  function editing() {
    const el = document.activeElement;
    return !!el && (el.tagName === 'INPUT' || el.tagName === 'SELECT');
  }

  // Escapes for BOTH places the result is used: as text, and inside a
  // double-quoted attribute. The textContent/innerHTML round trip alone
  // escapes & < >, but NOT the quote - and every value here goes into
  // value="..." / title="..." / data-name="...". An ABAP literal may
  // legitimately contain one (a( 'say "hi"' )), which then closed the
  // attribute early and mangled the form row.
  function esc(text) {
    const div = document.createElement('div');
    div.textContent = String(text);
    return div.innerHTML.replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  function newer(item) {
    return 'since ' + item.since + ' - newer than the UI5 floor ' + state.floor;
  }

  // The options of a bind picker for members that accept \`accepts\`.
  function bindOptions(accepts, bound) {
    const offers = (state.bindChoices && state.bindChoices[accepts]) || [];
    let html = '<option value="">' + (bound ? 'bound to ' + esc(bound) : '- bind to an attribute -') + '</option>';
    // an aggregation (or a list property) has no literal to go back to
    if (bound && accepts !== 'table') {
      html += '<option value="__unbind">- back to a literal -</option>';
    }
    if (!offers.some((o) => o.enabled)) {
      html += '<option disabled>no public attribute of a fitting type</option>';
    }
    for (const o of offers) {
      if (o.name === bound) { continue; }
      html += '<option value="' + esc(o.name) + '"' + (o.enabled ? '' : ' disabled') + '>' +
        esc(o.name) + (o.type ? ' : ' + esc(o.type) : '') + (o.note ? ' (' + esc(o.note) + ')' : '') + '</option>';
    }
    return html;
  }

  // Every message replaces the whole form, and the element that had the focus
  // with it: after each edit the Tab key started over at the top. The same
  // field or button of the new form gets it back - only while the form has
  // the focus at all, never out of the editor.
  function focusedSelector() {
    const el = document.activeElement;
    if (!el || !document.hasFocus() || !root.contains(el)) { return null; }
    if (el.id) { return '#' + el.id; }
    for (const name of ['name', 'bind', 'remove', 'bindsel', 'event']) {
      if (el.dataset[name] !== undefined) {
        return '[data-' + name + '="' + CSS.escape(el.dataset[name]) + '"]';
      }
    }
    return null;
  }

  function render() {
    const focused = focusedSelector();
    renderForm();
    const again = focused && root.querySelector(focused);
    if (again) { again.focus(); }
  }

  function renderForm() {
    if (!state) { return; }
    if (state.type === 'none') {
      root.innerHTML = '<p class="empty">' + esc(state.reason || 'No builder control under the cursor.') + '</p>';
      return;
    }
    // Pinned in a local rather than read from the state object when a message
    // is sent: a refresh may repoint the form at a different control between
    // the click and its handler, and the host refuses an edit whose tokenStart
    // is not the one it is showing. Capturing it here binds every message to
    // the form the user actually clicked.
    const tokenStart = state.tokenStart;
    if (openFor !== tokenStart) {
      openBind = null;
      pickedAggregation = null;
      openFor = tokenStart;
    }
    let html = '<h2><span id="title" role="button" tabindex="0" title="Go to the builder call">' + esc(state.label) + '</span></h2>';
    html += '<p class="qname">' + esc(state.control || 'unknown control - is the namespace declared?') +
      (state.floor ? ' · UI5 floor ' + esc(state.floor) : '') + '</p>';
    html += '<div class="rows">';
    for (const row of state.rows) {
      const tip = [row.type || '', row.tooNew ? newer(row) : ''].filter(Boolean).join(' · ');
      html += '<label class="' + (row.deprecated ? 'deprecated' : row.tooNew ? 'newer' : '') + '" title="' + esc(tip) + '">' + esc(row.name) + '</label>';
      if (!row.literal) {
        html += '<span class="expr' + (row.bound ? ' bound' : '') + '" title="' + esc(row.value) + '">' + esc(row.value) + '</span>';
      } else if (row.values && row.values.length) {
        html += '<select data-name="' + esc(row.name) + '" aria-label="' + esc(row.name) + '">' +
          row.values.map((v) => '<option' + (v === row.value ? ' selected' : '') + '>' + esc(v) + '</option>').join('') +
          (row.values.indexOf(row.value) < 0 ? '<option selected>' + esc(row.value) + '</option>' : '') +
          '</select>';
      } else {
        html += '<input data-name="' + esc(row.name) + '" aria-label="' + esc(row.name) + '" value="' + esc(row.value) + '">';
      }
      const bindable = row.accepts && (row.literal || row.bound);
      html += bindable
        ? '<button class="bind' + (openBind === row.name ? ' open' : '') + '" data-bind="' + esc(row.name) + '" aria-label="Bind ' + esc(row.name) + '" aria-expanded="' + (openBind === row.name) + '" title="Bind to an attribute of the class…">⛓</button>'
        : '<span class="spacer"></span>';
      html += '<button class="remove" data-remove="' + esc(row.name) + '" aria-label="Remove ' + esc(row.name) + '" title="Remove this attribute">✕</button>';
      if (bindable && openBind === row.name) {
        html += '<div class="bindline"><span class="hint">client->_bind( )</span>' +
          '<select data-bindsel="' + esc(row.name) + '" aria-label="Attribute to bind ' + esc(row.name) + ' to">' + bindOptions(row.accepts, row.bound) + '</select></div>';
      }
    }
    html += '</div>';
    if (state.canAppend) {
      html += '<div class="add">' +
        '<input id="add-name" list="members" placeholder="property" aria-label="Property to add">' +
        '<input id="add-value" list="member-values" placeholder="value" aria-label="Value of the property to add">' +
        '<button class="bind' + (openBind === '+' ? ' open' : '') + '" id="add-bind" aria-label="Bind the property to add" aria-expanded="' + (openBind === '+') + '" title="Bind the property instead of typing a value…">⛓</button>' +
        '<button class="primary" id="add-btn">Add</button>' +
        (openBind === '+' ? '<div class="bindline"><span class="hint">client->_bind( )</span><select id="add-bindsel" aria-label="Attribute to bind the new property to"></select></div>' : '') +
        '</div>';
      html += '<datalist id="members">' +
        state.addable.map((m) => '<option value="' + esc(m.name) + '">' +
          esc((m.type || '') + (m.tooNew ? ' · ' + newer(m) : '')) + '</option>').join('') +
        '</datalist><datalist id="member-values"></datalist>';
      const newerMembers = state.addable.filter((m) => m.tooNew);
      if (newerMembers.length) {
        html += '<p class="note newer">Newer than UI5 ' + esc(state.floor) + ', not offered: ' +
          newerMembers.map((m) => esc(m.name) + ' (' + esc(m.since) + ')').join(', ') + '</p>';
      }
    }
    if (state.events && state.events.length) {
      html += '<h3>Events</h3><div class="events">';
      for (const ev of state.events) {
        html += '<span class="mono' + (ev.tooNew ? ' newer' : '') + '"' + (ev.tooNew ? ' title="' + esc(newer(ev)) + '"' : '') + '>' + esc(ev.name) + '</span>';
        if (ev.wired) {
          html += '<span class="expr" title="' + esc(ev.wired) + '">' + esc(ev.wired) + '</span><span></span>';
        } else {
          html += '<span class="muted">' + (ev.tooNew ? esc('since ' + ev.since) : '') + '</span>' +
            '<button data-event="' + esc(ev.name) + '" aria-label="Add handler for ' + esc(ev.name) + '"' +
            (ev.tooNew || !state.canAppend ? ' disabled title="' + esc(ev.tooNew ? newer(ev) : 'the chain layout does not allow adding an attribute here') + '"' : ' title="Wire this event to a new handler"') +
            '>Add handler…</button>';
        }
      }
      html += '</div>';
    }
    const children = state.children;
    if (children && children.aggregations.length) {
      html += '<h3>Children</h3><div class="children"><div class="aggs">';
      for (const agg of children.aggregations) {
        html += '<span class="mono' + (agg.tooNew ? ' newer' : '') + '">' + esc(agg.name) + (agg.isDefault ? ' (default)' : '') + '</span>' +
          '<span class="muted">' + agg.count + (agg.multiple ? '' : ' of 1') + ' · ' + esc(agg.type) + (agg.tooNew ? ' · ' + esc(newer(agg)) : '') + '</span>';
      }
      html += '</div>';
      const usable = children.aggregations.filter((a) => !a.full && !a.tooNew);
      if (!pickedAggregation || !usable.some((a) => a.name === pickedAggregation)) {
        pickedAggregation = usable.length ? usable[0].name : null;
      }
      const blocked = children.refusal || (usable.length ? '' : 'Every aggregation is filled or newer than the floor.');
      html += '<div class="addchild"><select id="child-agg" aria-label="Aggregation to add a control to"' + (blocked ? ' disabled' : '') + '>' +
        children.aggregations.map((a) => '<option value="' + esc(a.name) + '"' +
          (a.full || a.tooNew ? ' disabled' : '') + (a.name === pickedAggregation ? ' selected' : '') + '>' +
          esc(a.name) + (a.full ? ' (filled)' : a.tooNew ? ' (since ' + esc(a.since) + ')' : '') + '</option>').join('') +
        '</select><select id="child-control" aria-label="Control to add"' + (blocked ? ' disabled' : '') + '></select>' +
        '<button id="child-add"' + (blocked ? ' disabled title="' + esc(blocked) + '"' : ' title="Add the control at the end of the aggregation"') + '>Add child</button></div>';
      if (children.refusal) {
        html += '<p class="note">' + esc(children.refusal) + '</p>';
      }
      html += '</div>';
    }
    root.innerHTML = html;

    const title = document.getElementById('title');
    const reveal = () => vscodeApi.postMessage({ type: 'reveal', tokenStart: tokenStart });
    title.addEventListener('click', reveal);
    title.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); reveal(); }
    });
    for (const el of root.querySelectorAll('[data-name]')) {
      el.addEventListener('change', () => {
        vscodeApi.postMessage({ type: 'set', name: el.dataset.name, value: el.value, tokenStart: tokenStart });
      });
    }
    for (const el of root.querySelectorAll('[data-remove]')) {
      el.addEventListener('click', () => {
        vscodeApi.postMessage({ type: 'remove', name: el.dataset.remove, tokenStart: tokenStart });
      });
    }
    for (const el of root.querySelectorAll('[data-bind]')) {
      el.addEventListener('click', () => {
        openBind = openBind === el.dataset.bind ? null : el.dataset.bind;
        render();
      });
    }
    for (const el of root.querySelectorAll('[data-bindsel]')) {
      el.addEventListener('change', () => {
        if (!el.value) { return; }
        vscodeApi.postMessage(el.value === '__unbind'
          ? { type: 'unbind', name: el.dataset.bindsel, tokenStart: tokenStart }
          : { type: 'bind', name: el.dataset.bindsel, attribute: el.value, tokenStart: tokenStart });
        openBind = null;
        el.blur();
      });
    }
    for (const el of root.querySelectorAll('[data-event]')) {
      el.addEventListener('click', () => {
        vscodeApi.postMessage({ type: 'addEvent', event: el.dataset.event, tokenStart: tokenStart });
      });
    }
    const addName = document.getElementById('add-name');
    const addBtn = document.getElementById('add-btn');
    if (addName && addBtn) {
      const addBind = document.getElementById('add-bind');
      const addBindSel = document.getElementById('add-bindsel');
      const sync = () => {
        const member = state.addable.find((m) => m.name === addName.value);
        const list = document.getElementById('member-values');
        list.innerHTML = (member && member.values ? member.values : [])
          .map((v) => '<option value="' + esc(v) + '">').join('');
        // a member newer than the floor is shown, not offered
        addBtn.disabled = !!(member && member.tooNew);
        addBtn.title = member && member.tooNew ? newer(member) : '';
        if (addBindSel) {
          addBindSel.innerHTML = member && member.accepts && !member.tooNew
            ? bindOptions(member.accepts, undefined)
            : '<option value="">' + (member ? (member.tooNew ? esc(newer(member)) : 'not bindable') : 'pick a property first') + '</option>';
        }
      };
      addName.addEventListener('input', sync);
      sync();
      addBtn.addEventListener('click', () => {
        const name = addName.value.trim();
        const value = document.getElementById('add-value').value;
        if (name) {
          vscodeApi.postMessage({ type: 'set', name: name, value: value, tokenStart: tokenStart });
        }
      });
      addBind.addEventListener('click', () => {
        const typed = addName.value;
        openBind = openBind === '+' ? null : '+';
        render();
        const again = document.getElementById('add-name');
        if (again) { again.value = typed; again.dispatchEvent(new Event('input')); }
      });
      if (addBindSel) {
        addBindSel.addEventListener('change', () => {
          const name = addName.value.trim();
          if (!addBindSel.value || !name) { return; }
          vscodeApi.postMessage({ type: 'bind', name: name, attribute: addBindSel.value, tokenStart: tokenStart });
          openBind = null;
          addBindSel.blur();
        });
      }
    }
    const aggSel = document.getElementById('child-agg');
    const ctlSel = document.getElementById('child-control');
    const childAdd = document.getElementById('child-add');
    if (aggSel && ctlSel && childAdd && children) {
      const fill = () => {
        const agg = children.aggregations.find((a) => a.name === aggSel.value);
        const offers = agg ? children.candidates[agg.type] || [] : [];
        const option = (c) => '<option value="' + esc(c.control) + '"' + (c.tooNew ? ' disabled' : '') + '>' +
          esc(c.label) + (c.tooNew ? ' (since ' + esc(c.since) + ')' : '') + '</option>';
        const group = (label, list) => list.length
          ? '<optgroup label="' + esc(label) + '">' + list.map(option).join('') + '</optgroup>'
          : '';
        ctlSel.innerHTML = offers.length
          ? group('Common', offers.filter((c) => c.common && !c.tooNew)) +
            group('All', offers.filter((c) => !c.common && !c.tooNew)) +
            group('Newer than UI5 ' + state.floor, offers.filter((c) => c.tooNew))
          : '<option disabled>no control of a declared library fits</option>';
        if (!children.refusal && agg) {
          childAdd.disabled = !offers.some((c) => !c.tooNew);
        }
      };
      fill();
      aggSel.addEventListener('change', () => { pickedAggregation = aggSel.value; fill(); });
      childAdd.addEventListener('click', () => {
        if (!aggSel.value || !ctlSel.value) { return; }
        vscodeApi.postMessage({ type: 'addChild', aggregation: aggSel.value, control: ctlSel.value, tokenStart: tokenStart });
      });
    }
  }

  window.addEventListener('message', (event) => {
    const msg = event.data || {};
    if (msg.type !== 'control' && msg.type !== 'none') { return; }
    if (editing()) { queued = msg; return; } // do not yank the form mid-edit
    // what is still queued is older than this - rendered after it, the form
    // went back to values the source no longer has
    queued = null;
    state = msg;
    render();
  });
  window.addEventListener('focusout', () => {
    setTimeout(() => {
      if (queued && !editing()) { state = queued; queued = null; render(); }
    }, 100);
  });
})();
</script>
</body>
</html>`;
}

// ---------------------------------------------------------------------------
// Static view preview (no system)
// ---------------------------------------------------------------------------

export interface ViewPreviewOptions {
  nonce: string;
  /** What the webview may load images from - `webview.cspSource`. */
  cspSource: string;
  /** The class or file the pictures are of. */
  title: string;
  /** One entry per view the file builds, already converted to webview URIs. */
  shots: ReadonlyArray<{ uri: string; label: string; boxes?: import("./inspect").ControlBox[] }>;
  live?: boolean;
  version?: number;
  /** Theme and viewport the pictures were taken in, for the caption. */
  theme: string;
  viewport: string;
  /** Where the model came from - a mock file, or the class itself. An empty
   *  table is a correct rendering of a model with no rows, and without this
   *  nobody can tell that from a broken binding. */
  data: string;
  /** Render errors that came WITH the pictures - shown, never hidden: a view
   *  with one broken binding still renders, and the picture is of the half
   *  that came up. */
  errors: readonly string[];
  /** Set while a re-render is in flight, so the last picture stays visible
   *  instead of the panel going blank on every save. */
  busy?: boolean;
  /** No picture at all - the message says why in the panel's own words. */
  problem?: string;
}

/**
 * The systemless view preview: the PNGs the render gate took, with what they
 * are of underneath them.
 *
 * Pictures rather than a live DOM on purpose. The renderer is a headless
 * Chromium outside this window, and piping its document into a webview would
 * mean shipping the whole UI5 runtime through the extension host to fake an
 * app that cannot round-trip anyway. A picture is what there is to see, and
 * it is honest about being one.
 */
export function viewPreviewHtml(options: ViewPreviewOptions): string {
  const { nonce, cspSource, title, shots, theme, viewport, data, errors, busy, problem } = options;
  const caption = `${escapeHtml(theme)} · ${escapeHtml(viewport)} · ${escapeHtml(data)}`;
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src ${cspSource}; style-src 'nonce-${nonce}'; script-src 'nonce-${nonce}';">
<title>abap2UI5 View Preview</title>
<style nonce="${nonce}">
${BASE_CSS}
  body { padding: 12px 16px; overflow: auto; }
  h2 { font-size: 1.05em; margin: 0 0 2px; font-weight: 600; }
  .meta { opacity: 0.65; margin: 0 0 14px; font-size: 0.92em; }
  /* Side by side as soon as there is more than one: a device matrix and a
   * before/after comparison are both about seeing two pictures AT ONCE, and
   * stacked they would be a scroll apart. */
  .shots { display: flex; flex-wrap: wrap; gap: 16px; align-items: flex-start; }
  .shot { margin: 0 0 18px; flex: 1 1 320px; min-width: 0; }
  .shot img {
    max-width: 100%;
    border: 1px solid var(--vscode-panel-border, rgba(128,128,128,0.4));
    border-radius: 4px;
    display: block;
  }
  .devices { display: flex; flex-wrap: wrap; gap: 5px; margin-bottom: 12px; }
  .devices button { border: 0; border-radius: 3px; padding: 5px 9px; cursor: pointer;
    color: var(--vscode-button-secondaryForeground); background: var(--vscode-button-secondaryBackground); }
  .devices button:hover { background: var(--vscode-button-secondaryHoverBackground); }
  .surface { position: relative; width: fit-content; max-width: 100%; }
  .surface svg { position: absolute; inset: 0; width: 100%; height: 100%; }
  .surface rect { fill: transparent; cursor: pointer; }
  .surface rect:hover, .surface rect:focus, .surface rect.active {
    fill: var(--vscode-editor-selectionBackground); fill-opacity: .38;
    stroke: var(--vscode-focusBorder); stroke-width: 2px; vector-effect: non-scaling-stroke;
  }
  .shot figcaption { opacity: 0.65; font-size: 0.9em; margin-top: 4px; }
  .problem, .errors {
    border-left: 3px solid var(--vscode-editorWarning-foreground, #cca700);
    padding: 6px 10px;
    margin: 0 0 14px;
    background: var(--vscode-textBlockQuote-background, rgba(128,128,128,0.1));
  }
  .errors ul { margin: 4px 0 0; padding-left: 18px; }
  .errors code { font-family: var(--vscode-editor-font-family, monospace); }
  .busy { opacity: 0.5; }
  .loading { color: var(--vscode-descriptionForeground); text-align: center; padding: 2em 0; }
</style>
</head>
<body>
  <h2>${escapeHtml(title)}</h2>
  ${options.live ? `<div class="devices">
    <button data-viewport="1280x900">Desktop</button><button data-viewport="768x1024">Tablet</button>
    <button data-viewport="390x844">Phone</button><button data-viewport="390x844,768x1024,1280x900">All</button>
    <button data-viewport="configured">Configured</button>
  </div>` : ""}
  <p class="meta">${options.live ? "Live · " : ""}${caption}${busy ? " · rendering…" : ""}</p>
  ${problem ? `<p class="problem">${escapeHtml(problem)}</p>` : ""}
  ${
    errors.length
      ? `<div class="errors"><strong>${errors.length} render error${
          errors.length === 1 ? "" : "s"
        }</strong> - the picture shows what came up regardless:<ul>${errors
          .map((e) => `<li><code>${escapeHtml(e)}</code></li>`)
          .join("")}</ul></div>`
      : ""
  }
  ${
    busy && !shots.length
      ? `<p class="loading">Rendering the view in headless Chromium - the first run may take a few seconds…</p>`
      : ""
  }
  <div class="shots ${busy ? "busy" : ""}">
  ${shots
    .map(
      (shot) => `<figure class="shot">
    <div class="surface"><img src="${escapeHtml(shot.uri)}" alt="${escapeHtml(shot.label)}">
    ${options.live && shot.boxes?.length ? `<svg viewBox="0 0 1 1" preserveAspectRatio="none">
      ${shot.boxes.map(b => `<rect tabindex="0" role="button" aria-label="${escapeHtml(b.label)}" data-start="${b.start}"
        x="${b.x}" y="${b.y}" width="${b.w}" height="${b.h}"><title>${escapeHtml(b.label)}</title></rect>`).join("")}
    </svg>` : ""}</div>
    <figcaption>${escapeHtml(shot.label)}</figcaption>
  </figure>`
    )
    .join("\n  ")}
  </div>
${options.live ? `<script nonce="${nonce}">
  const api = acquireVsCodeApi();
  for (const button of document.querySelectorAll("button[data-viewport]")) {
    button.addEventListener("click", () => api.postMessage({ viewport: button.dataset.viewport }));
  }
  function jump(event) {
    const start = event.target.dataset?.start;
    if (start !== undefined) api.postMessage({start: Number(start), version: ${options.version ?? -1}});
  }
  document.addEventListener("click", jump);
  document.addEventListener("keydown", event => {
    if (event.key === "Enter" || event.key === " ") jump(event);
  });
  window.addEventListener("message", event => {
    for (const rect of document.querySelectorAll("rect[data-start]")) {
      rect.classList.toggle("active", Number(rect.dataset.start) === event.data?.start);
    }
  });
</script>` : ""}
</body>
</html>`;
}

// ---------------------------------------------------------------------------
// App navigation map
// ---------------------------------------------------------------------------

/** The map panel around a rendered SVG (see navmap.ts). App nodes carry
 *  `data-file`; a click posts it to the host, which opens the class. */
export function navMapHtml(options: {
  nonce: string;
  svg: string;
  appCount: number;
  edgeCount: number;
  /** True when the workspace scan stopped at its file cap - the map may
   *  then be missing apps, and says so instead of posing as complete. */
  truncated?: boolean;
}): string {
  const { nonce, svg, appCount, edgeCount, truncated } = options;
  const empty = appCount === 0;
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'nonce-${nonce}'; script-src 'nonce-${nonce}';">
<title>abap2UI5 App Navigation</title>
<style nonce="${nonce}">
${BASE_CSS}
  body { padding: 12px 16px; overflow: auto; }
  .meta { opacity: 0.65; margin: 0 0 14px; }
  svg { max-width: none; }
  .edge {
    fill: none;
    stroke: var(--vscode-editorLineNumber-foreground, #888);
    stroke-width: 1.4;
    opacity: 0.75;
  }
  #arrow path { fill: var(--vscode-editorLineNumber-foreground, #888); }
  .node rect {
    fill: var(--vscode-button-secondaryBackground, rgba(128,128,128,0.15));
    stroke: var(--vscode-panel-border, rgba(128,128,128,0.4));
  }
  .edge[data-file] { cursor: pointer; pointer-events: stroke; }
  .edge[data-file]:hover { stroke: var(--vscode-focusBorder); opacity: 1; }
  .node[data-file] { cursor: pointer; }
  .node[data-file]:focus-visible, .edge[data-file]:focus-visible { outline: none; }
  .edge[data-file]:focus-visible { stroke: var(--vscode-focusBorder); stroke-width: 3; opacity: 1; }
  .node[data-file]:focus-visible rect { stroke: var(--vscode-focusBorder); stroke-width: 2; }
  .node[data-file]:hover rect {
    stroke: var(--vscode-focusBorder);
    fill: var(--vscode-toolbar-hoverBackground, rgba(128,128,128,0.25));
  }
  .node text {
    fill: var(--vscode-foreground);
    font-family: var(--vscode-editor-font-family, monospace);
    font-size: 12px;
  }
  .node.ext rect { stroke-dasharray: 4 3; opacity: 0.7; }
  .node.ext text { opacity: 0.7; }
  #refresh {
    padding: 3px 10px;
    margin: 0 0 14px;
    color: var(--vscode-button-secondaryForeground, var(--vscode-foreground));
    background: var(--vscode-button-secondaryBackground, transparent);
    border-color: var(--vscode-panel-border, rgba(128,128,128,0.35));
  }
  #refresh:hover {
    background: var(--vscode-button-secondaryHoverBackground, var(--vscode-toolbar-hoverBackground));
  }
</style>
</head>
<body>
  <p class="meta">${
    empty
      ? "No abap2UI5 app classes found in the workspace - the map draws every class implementing <code>z2ui5_if_app</code> and each <code>nav_app_call( )</code> between them."
      : `${appCount} app${appCount === 1 ? "" : "s"}, ${edgeCount} navigation${
          edgeCount === 1 ? "" : "s"
        } - dashed nodes are nav targets whose source is not in this workspace. Click a node to open its class, an arrow to jump to its <code>nav_app_call( )</code>.`
  }${truncated ? " The scan stopped at its file cap - apps beyond it may be missing." : ""}</p>
  <button id="refresh">Refresh</button>
  ${svg}
<script nonce="${nonce}">
(function () {
  const vscodeApi = acquireVsCodeApi();
  // SVG shapes take neither focus nor keys by themselves. Their <title> is
  // the name a screen reader announces.
  function onActivate(el, run) {
    el.setAttribute('tabindex', '0');
    el.setAttribute('role', 'button');
    el.addEventListener('click', run);
    el.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); run(); }
    });
  }
  for (const node of document.querySelectorAll('.node[data-file]')) {
    onActivate(node, () => {
      vscodeApi.postMessage({ type: 'open', file: node.dataset.file });
    });
  }
  // an edge carries the nav_app_call( ) that draws it - clicking the arrow
  // jumps to that call rather than to the top of the class
  for (const edge of document.querySelectorAll('.edge[data-file]')) {
    onActivate(edge, () => {
      vscodeApi.postMessage({
        type: 'open',
        file: edge.dataset.file,
        offset: Number(edge.dataset.offset),
      });
    });
  }
  document.getElementById('refresh')?.addEventListener('click', () => {
    vscodeApi.postMessage({ type: 'refresh' });
  });
})();
</script>
</body>
</html>`;
}

