const http = require('http');
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright-core');

const PORT = 3333;
let browser = null;
let isRecording = false;
let isPaused = false;
let steps = [];
let sseClients = [];

function broadcast(event, data) {
  const payload = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
  sseClients.forEach((res) => res.write(payload));
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let body = '';
    req.on('data', (chunk) => (body += chunk));
    req.on('end', () => {
      try {
        resolve(body ? JSON.parse(body) : {});
      } catch (err) {
        reject(err);
      }
    });
  });
}

async function startRecorder(targetUrl, channel = 'msedge') {
  if (browser) await browser.close().catch(() => {});

  browser = await chromium.launch({
    channel, // 'msedge' atau 'chrome' bawaan Windows
    headless: false,
    args: ['--start-maximized']
  });

  const context = await browser.newContext({
    viewport: null,
    ignoreHTTPSErrors: true
  });

  isRecording = true;
  isPaused = false;

  browser.on('disconnected', () => {
    browser = null;
    isRecording = false;
    isPaused = false;
    broadcast('status', { isRecording, isPaused });
  });

  // Bridge: menerima aksi dari semua tab di browser
  await context.exposeFunction('__recordAction', (evt) => {
    if (!isRecording || isPaused) return;
    const step = {
      id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
      ...evt
    };
    steps.push(step);
    broadcast('step', step);
  });

  // Injeksi otomatis di setiap halaman, reload, redirect SSO, dan tab baru
  await context.addInitScript(() => {
    if (window.__QA_RECORDER_LOADED__) return;
    window.__QA_RECORDER_LOADED__ = true;

    function isSafeId(id) {
      if (!id) return false;
      if (/^:r[0-9a-z]+:$/i.test(id)) return false; // React useId()
      if (/\d{5,}/.test(id)) return false; // ID angka dinamis
      return true;
    }

    function escapeXPathVal(str) {
      return str.replace(/'/g, "\\'");
    }

    function makeUnique(xpath, targetEl) {
      try {
        const snap = document.evaluate(
          xpath,
          document,
          null,
          XPathResult.ORDERED_NODE_SNAPSHOT_TYPE,
          null
        );
        if (snap.snapshotLength === 1 && snap.snapshotItem(0) === targetEl) {
          return xpath;
        }
        for (let i = 0; i < snap.snapshotLength; i++) {
          if (snap.snapshotItem(i) === targetEl) {
            return `(${xpath})[${i + 1}]`;
          }
        }
      } catch (_) {}
      return null;
    }

    function buildSmartXPath(el) {
      const tag = el.tagName.toLowerCase();

      // 1. data-testid
      const testId = el.getAttribute('data-testid');
      if (testId) {
        const res = makeUnique(`//*[@data-testid='${testId}']`, el);
        if (res) return res;
      }

      // 2. ID statis
      if (isSafeId(el.id)) {
        const res = makeUnique(`//*[@id='${el.id}']`, el);
        if (res) return res;
      }

      // 3. Placeholder (ideal untuk input/search bar)
      const placeholder = el.getAttribute('placeholder');
      if (placeholder && !placeholder.includes("'")) {
        const res = makeUnique(`//${tag}[@placeholder='${placeholder}']`, el);
        if (res) return res;
      }

      // 4. Name attribute
      const nameAttr = el.getAttribute('name');
      if (nameAttr && !nameAttr.includes("'")) {
        const res = makeUnique(`//${tag}[@name='${nameAttr}']`, el);
        if (res) return res;
      }

      // 5. Custom dropdown (aria-haspopup="listbox") dengan auto-indexing
      if (el.getAttribute('aria-haspopup') === 'listbox') {
        const res = makeUnique(`//${tag}[@aria-haspopup='listbox']`, el);
        if (res) return res;
      }

      // 6. Teks pendek unik (dengan auto-indexing jika ada kembaran)
      const rawText = (el.innerText || el.textContent || '').replace(/\s+/g, ' ').trim();
      if (rawText && rawText.length <= 45 && !rawText.includes("'")) {
        const res = makeUnique(`//${tag}[normalize-space()='${rawText}']`, el);
        if (res) return res;
      }

      // 7. aria-label
      const ariaLabel = el.getAttribute('aria-label');
      if (ariaLabel && !ariaLabel.includes("'")) {
        const res = makeUnique(`//${tag}[@aria-label='${ariaLabel}']`, el);
        if (res) return res;
      }

      // 8. Fallback structural path (berhenti di parent yang punya ID aman)
      let parts = [];
      let curr = el;
      while (curr && curr.nodeType === 1) {
        if (curr !== el && isSafeId(curr.id)) {
          parts.unshift(`//*[@id='${curr.id}']`);
          return parts.join('/');
        }
        let idx = 1;
        let sib = curr.previousElementSibling;
        while (sib) {
          if (sib.tagName === curr.tagName) idx++;
          sib = sib.previousElementSibling;
        }
        parts.unshift(`${curr.tagName.toLowerCase()}[${idx}]`);
        curr = curr.parentElement;
      }
      return '/' + parts.join('/');
    }

    function getElementLabel(el) {
      const text = (el.innerText || el.getAttribute('placeholder') || el.getAttribute('aria-label') || el.getAttribute('name') || el.tagName)
        .replace(/\s+/g, ' ')
        .trim();
      return text.slice(0, 35) || el.tagName.toLowerCase();
    }

    // Visual highlight saat kursor hover
    let lastHovered = null;
    document.addEventListener('mouseover', (e) => {
      const target = e.target.closest('button, a, label, input, select, textarea, [role="option"], [role="tab"]') || e.target;
      if (lastHovered && lastHovered !== target) {
        lastHovered.style.outline = lastHovered.dataset.__origOutline || '';
      }
      if (target && target.style) {
        if (target.dataset.__origOutline === undefined) {
          target.dataset.__origOutline = target.style.outline || '';
        }
        target.style.outline = '2px solid #ef4444';
        lastHovered = target;
      }
    }, true);

    // Rekam aksi klik (capture phase agar lolos dari stopPropagation framework JS)
    document.addEventListener('click', (e) => {
      const el = e.target.closest('button, a, label, [role="option"], [role="tab"], [role="menuitem"], input, select') || e.target;
      const tag = el.tagName.toLowerCase();

      // Lewati klik pada input teks/select agar tidak dobel dengan event change/input
      if (tag === 'select' || tag === 'textarea') return;
      if (tag === 'input' && !['checkbox', 'radio', 'submit', 'button'].includes(el.type)) return;

      window.__recordAction({
        type: 'click',
        tag,
        label: getElementLabel(el),
        xpath: buildSmartXPath(el),
        placeholder: el.getAttribute('placeholder') || '',
        text: (el.innerText || '').replace(/\s+/g, ' ').trim().slice(0, 45)
      });
    }, true);

    // Rekam input teks, textarea, dan dropdown <select>
    document.addEventListener('change', (e) => {
      const el = e.target;
      const tag = el.tagName.toLowerCase();

      if (tag === 'select') {
        const selectedLabel = el.options[el.selectedIndex]?.text?.trim() || el.value;
        window.__recordAction({
          type: 'select',
          tag,
          label: getElementLabel(el),
          xpath: buildSmartXPath(el),
          value: selectedLabel
        });
      } else if (tag === 'textarea' || (tag === 'input' && !['checkbox', 'radio', 'file'].includes(el.type))) {
        window.__recordAction({
          type: 'input',
          tag,
          label: getElementLabel(el),
          xpath: buildSmartXPath(el),
          placeholder: el.getAttribute('placeholder') || '',
          value: el.value
        });
      }
    }, true);
  });

  const page = await context.newPage();
  const normalizedUrl = /^https?:\/\//i.test(targetUrl) ? targetUrl : `https://${targetUrl}`;

  // Catat langkah navigasi awal
  const navStep = {
    id: Date.now().toString(36),
    type: 'goto',
    label: 'Buka URL',
    value: normalizedUrl,
    xpath: ''
  };
  steps.push(navStep);
  broadcast('step', navStep);
  broadcast('status', { isRecording, isPaused });

  await page.goto(normalizedUrl, { waitUntil: 'domcontentloaded' }).catch(() => {});
}

const server = http.createServer(async (req, res) => {
  const urlObj = new URL(req.url, `http://localhost:${PORT}`);

  if (req.method === 'GET' && urlObj.pathname === '/') {
    const html = fs.readFileSync(path.join(__dirname, 'ui.html'), 'utf-8');
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    return res.end(html);
  }

  if (req.method === 'GET' && urlObj.pathname === '/events') {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      Connection: 'keep-alive'
    });
    res.write(`event: init\ndata: ${JSON.stringify({ steps, isRecording, isPaused })}\n\n`);
    sseClients.push(res);
    req.on('close', () => {
      sseClients = sseClients.filter((c) => c !== res);
    });
    return;
  }

  if (req.method === 'POST' && urlObj.pathname === '/api/start') {
    try {
      const { url, channel } = await readJsonBody(req);
      await startRecorder(url || 'https://example.com', channel || 'msedge');
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ ok: true }));
    } catch (err) {
      res.writeHead(500, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ ok: false, error: err.message }));
    }
  }

  if (req.method === 'POST' && urlObj.pathname === '/api/stop') {
    if (browser) await browser.close().catch(() => {});
    browser = null;
    isRecording = false;
    isPaused = false;
    broadcast('status', { isRecording, isPaused });
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ ok: true }));
  }

  if (req.method === 'POST' && urlObj.pathname === '/api/pause') {
    isPaused = !isPaused;
    broadcast('status', { isRecording, isPaused });
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ isPaused }));
  }

  if (req.method === 'POST' && urlObj.pathname === '/api/clear') {
    steps = [];
    broadcast('clear', {});
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ ok: true }));
  }

  if (req.method === 'DELETE' && urlObj.pathname.startsWith('/api/steps/')) {
    const id = urlObj.pathname.split('/').pop();
    steps = steps.filter((s) => s.id !== id);
    broadcast('sync', { steps });
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ ok: true }));
  }

  res.writeHead(404);
  res.end('Not found');
});

server.listen(PORT, () => {
  console.log(`\n================================================`);
  console.log(`  QA Web Recorder aktif di: http://localhost:${PORT}`);
  console.log(`================================================\n`);
});