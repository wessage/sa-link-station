// Copyright (c) 2026 wessage. Part of SA LINK STATION(TM). See NOTICE.md for the license and trademarks.
// SA LINK STATION — opens zip, 7z and rar archives (used for BIOS, firmware and key files)
// Zips are read directly; 7z and rar use the extractors that ship with EmulatorJS (www/ejs/compression),
// started the same way EmulatorJS starts them.
(function (G) {
'use strict';
const S = G.SALINK;

function kindOf(b) {
  if (b[0] === 0x50 && b[1] === 0x4B && (b[2] === 3 || b[2] === 5 || b[2] === 7)) return 'zip';
  if (b[0] === 0x37 && b[1] === 0x7A && b[2] === 0xBC && b[3] === 0xAF && b[4] === 0x27 && b[5] === 0x1C) return '7z';
  if (b[0] === 0x52 && b[1] === 0x61 && b[2] === 0x72 && b[3] === 0x21 && b[4] === 0x1A && b[5] === 0x07) return 'rar';
  return null;
}
async function archiveKind(blob) { return kindOf(new Uint8Array(await blob.slice(0, 8).arrayBuffer())); }

async function workerScript(kind) {
  const file = { zip: 'extractzip.js', '7z': 'extract7z.js', rar: 'libunrar.js' }[kind];
  const r = await fetch('ejs/compression/' + file);
  if (!r.ok) throw new Error(`this version can’t open .${kind} files. Unpack it first and add the files inside`);
  const code = await r.text();
  if (kind !== 'rar') return code;
  const w = await fetch('ejs/compression/libunrar.wasm');
  if (!w.ok) throw new Error('this version can’t open .rar files. Unpack it first and add the files inside');
  const wasm = URL.createObjectURL(new Blob([await w.arrayBuffer()], { type: 'application/wasm' }));
  return `let dataToPass = [];
Module = {
  monitorRunDependencies: function (left) { if (left == 0) setTimeout(function () { unrar(dataToPass, null); }, 100); },
  onRuntimeInitialized: function () {},
  locateFile: function () { return ${JSON.stringify(wasm)}; }
};
${code}
let unrar = function (data, password) {
  let rarContent = readRARContent(data.map(function (d) { return { name: d.name, content: new Uint8Array(d.content) }; }), password, function () {});
  let rec = function (entry) {
    if (!entry) return;
    if (entry.type === 'file') postMessage({ t: 2, file: entry.fullFileName, size: entry.fileSize, data: entry.fileContent });
    else if (entry.type === 'dir') Object.keys(entry.ls).forEach(function (k) { rec(entry.ls[k]); });
  };
  rec(rarContent);
  postMessage({ t: 1 });
};
onmessage = function (e) { dataToPass.push({ name: 'archive.rar', content: e.data }); };`;
}

function viaWorker(kind, bytes) {
  return workerScript(kind).then((code) => new Promise((resolve, reject) => {
    const url = URL.createObjectURL(new Blob([code], { type: 'application/javascript' }));
    const worker = new Worker(url), files = [];
    const done = (fn, v) => { clearTimeout(t); worker.terminate(); URL.revokeObjectURL(url); fn(v); };
    const t = setTimeout(() => done(reject, new Error('opening the archive took too long')), 120000);
    worker.onerror = (e) => done(reject, new Error(`couldn’t open the .${kind} file (${e.message || 'damaged or password protected'})`));
    worker.onmessage = (e) => {
      const m = e.data; if (!m) return;
      if (m.t === 2 && m.data && !/\/$/.test(m.file)) files.push({ name: String(m.file).replace(/\\/g, '/'), bytes: new Uint8Array(m.data) });
      if (m.t === 1) done(resolve, files);
    };
    worker.postMessage(bytes);
  }));
}

// returns null for a file that isn't an archive, otherwise [{ name: 'USA/IPL.bin', bytes }]
async function unpack(blob) {
  const kind = await archiveKind(blob);
  if (!kind) return null;
  const bytes = new Uint8Array(await blob.arrayBuffer());
  if (kind === 'zip') {
    try {
      const z = await S.unzipAll(bytes);
      if (z) { const out = []; for (const e of z.entries) out.push({ name: e.name, bytes: await z.read(e) }); return out; }
    } catch (e) { /* fall back to EmulatorJS's extractor below */ }
  }
  return viaWorker(kind, bytes);
}

S.unpack = unpack;
S.archiveKind = archiveKind;
})(window);
