// Copyright 2027 The Manganese Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

// PDFs, which Blink cannot show. The engine has an empty document for one, so that it
// is in a tab's history like any other, and this lies over the tab: Mozilla's pdf.js
// (tools/fetch_pdfjs.sh), loaded with the first. It runs here and not in the engine, as
// scripts are faster here, and text can be selected and copied as in any page.

const HOME = new URL('./dist/pdfjs/', import.meta.url).href;

let library;  // Promise of { pdfjs, viewer }.
function load() {
  return library ??= (async () => {
    const pdfjs = await import(`${HOME}pdf.min.mjs`);
    pdfjs.GlobalWorkerOptions.workerSrc = `${HOME}pdf.worker.min.mjs`;
    globalThis.pdfjsLib = pdfjs;  // Where the viewer looks for it.
    const style = document.createElement('link');
    style.rel = 'stylesheet';
    style.href = `${HOME}pdf_viewer.css`;
    document.head.append(style);
    return { pdfjs, viewer: await import(`${HOME}pdf_viewer.mjs`) };
  })();
}

const make = (name, className, text) => {
  const element = document.createElement(name);
  if (className) element.className = className;
  if (text) element.textContent = text;
  return element;
};

// `element` lies over the tabs' pages. onOpen(url) opens a link's address in a tab, and
// onSave({ name, bytes }) saves the file.
export function createPdf({ element, onOpen, onSave }) {
  const shown = new Map();  // By tab: { view, file, close }.

  function open(tab, file) {
    close(tab);
    const view = make('div');
    const pages = make('div', 'pages');
    pages.tabIndex = 0;
    const list = make('div', 'pdfViewer');
    pages.append(list);
    const bar = make('div', 'bar');
    const count = make('output', '', '…');
    const button = (label, title, run) => {
      const one = make('button', '', label);
      one.type = 'button';
      one.setAttribute('aria-label', title);
      one.onclick = run;
      return one;
    };
    let shows = null;  // The viewer, once it is there.
    // Drawn sharp again a moment after the last of them.
    const zoom = (by, origin) => {
      if (!shows) return;
      const factor = Math.min(6, Math.max(.25, shows.currentScale * by)) /
          shows.currentScale;
      shows.updateScale({ scaleFactor: factor, drawingDelay: 300, origin });
    };
    bar.append(
        count, button('−', 'Smaller', () => zoom(1 / 1.25)),
        button('+', 'Larger', () => zoom(1.25)),
        button('Save', 'Save this file', () => onSave(file)));
    view.append(pages, bar);
    element.append(view);
    let task = null;
    let gone = false;
    const one = { view, pages, zoom, close() {
      gone = true;
      shows?.setDocument(null);
      task?.destroy();
      view.remove();
    } };
    shown.set(tab, one);

    (async () => {
      const { pdfjs, viewer } = await load();
      if (gone) return;
      task = pdfjs.getDocument({
        data: file.bytes.slice(), cMapUrl: `${HOME}cmaps/`, cMapPacked: true,
        standardFontDataUrl: `${HOME}standard_fonts/`, wasmUrl: `${HOME}wasm/`,
        iccUrl: `${HOME}iccs/`, isEvalSupported: false, enableXfa: false });
      task.onPassword = (answer) => {
        const password = prompt(`${file.name} has a password.`);
        if (password == null) task.destroy();
        else answer(password);
      };
      const pdf = await task.promise;
      if (gone) return;
      const eventBus = new viewer.EventBus();
      const linkService = new viewer.PDFLinkService({ eventBus });
      // A tablet gives a page little memory for canvases.
      shows = new viewer.PDFViewer({
        container: pages, viewer: list, eventBus, linkService, removePageBorders: true,
        maxCanvasPixels: 2 ** 23, annotationMode: pdfjs.AnnotationMode.ENABLE });
      linkService.setViewer(shows);
      const tell = () => {
        count.textContent = `${shows.currentPageNumber} of ${pdf.numPages}`;
      };
      eventBus.on('pagesinit', () => {
        shows.currentScaleValue = 'auto';
        tell();
      });
      eventBus.on('pagechanging', tell);
      shows.setDocument(pdf);
      linkService.setDocument(pdf);
    })().catch((error) => {
      if (gone) return;
      count.textContent = '';
      pages.replaceChildren(
          make('p', 'problem', `This PDF cannot be shown: ${error.message}`));
    });
  }

  function close(tab) {
    shown.get(tab)?.close();
    shown.delete(tab);
  }

  // A pinch, which WebKit tells of so, and a trackpad elsewhere with Control.
  const pinch = (tab, factor, origin) => tab?.zoom(factor, origin);
  const inFront = () => [...shown.values()].find(({ view }) => !view.hidden);
  let last = 1;
  element.addEventListener('gesturestart', () => { last = 1; });
  element.addEventListener('gesturechange', (event) => {
    if (Math.abs(event.scale / last - 1) < .03) return;
    pinch(inFront(), event.scale / last, [event.clientX, event.clientY]);
    last = event.scale;
  });
  element.addEventListener('wheel', (event) => {
    if (!event.ctrlKey) return;
    event.preventDefault();
    pinch(inFront(), Math.exp(-event.deltaY / 100), [event.clientX, event.clientY]);
  }, { passive: false });

  // Links: those within the file go where they lead by themselves.
  element.addEventListener('click', (event) => {
    const link = event.target.closest('a[href]');
    if (!link || link.getAttribute('href').startsWith('#')) return;
    event.preventDefault();
    if (/^https?:/i.test(link.href)) onOpen(link.href);
  });

  return {
    open, close,
    // Shows what there is for `tab`. Returns whether there is something.
    show(tab) {
      const now = shown.get(tab);
      for (const { view } of shown.values()) view.hidden = view !== now?.view;
      element.hidden = !now;
      return !!now;
    },
    focus(tab) { shown.get(tab)?.pages.focus({ preventScroll: true }); },
  };
}
