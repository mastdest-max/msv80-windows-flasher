// Loaded into the dashboard and setup pages (before their own script) in the preview: the page's fetch() and
// XMLHttpRequest calls go to the simulated board (board.js) instead of the real board's web server.
{
const B = window.PMUBoard;
window.fetch = (url, opt) => Promise.resolve().then(() => {
  const r = B.route(String(url), (opt && opt.method) || 'GET', opt && opt.body);
  return new Response(r.body, {status: r.status, headers: {'Content-Type': r.type}});
});
window.XMLHttpRequest = class {                         // firmware upload (Files tab)
  constructor() { this.upload = {}; this.status = 0; this.responseText = ''; }
  open(m, url) { this.url = url; }
  async send(fd) {
    const pin = new URL(this.url, 'http://pmu.local').searchParams.get('pin');
    const r = await B.upload(pin, fd.get('firmware'), (loaded, total) =>
      this.upload.onprogress && this.upload.onprogress({lengthComputable: true, loaded, total}));
    this.status = 200; this.responseText = JSON.stringify(r); this.onload && this.onload();
  }
};
// the preview runs in a sandboxed frame: no confirm() dialogs and no downloads
window.confirm = () => true;
const toast = t => {
  let d = document.getElementById('pmu-toast');
  if (!d) {
    d = document.createElement('div'); d.id = 'pmu-toast';
    d.style.cssText = 'position:fixed;left:12px;right:12px;bottom:76px;background:#ffcf5a;color:#111;padding:10px 12px;border-radius:8px;font:600 14px system-ui;z-index:9';
    document.body.appendChild(d);
  }
  d.textContent = t; d.style.display = 'block'; clearTimeout(d.t); d.t = setTimeout(() => d.style.display = 'none', 2600);
};
const aclick = HTMLAnchorElement.prototype.click;
HTMLAnchorElement.prototype.click = function () {
  if (this.download) { toast('Preview: downloads are switched off here. On the board this saves ' + this.download); return; }
  return aclick.call(this);
};
document.addEventListener('click', e => {
  const a = e.target.closest && e.target.closest('a');
  if (!a) return;
  if (a.download) { e.preventDefault(); toast('Preview: downloads are switched off here. On the board this saves ' + a.download); return; }
  const h = a.getAttribute('href');
  if (h === '/' || h === '/config') {
    e.preventDefault();
    const page = h === '/' ? 'dash' : 'setup';
    try { parent.postMessage({pmuPage: page}, '*'); } catch (err) {}
    location.href = page === 'dash' ? 'dash.html' : 'config.html';
  }
}, true);
}
