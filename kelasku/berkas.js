// berkas.js — membuat & membaca file Word (.docx) dan Excel (.xlsx) langsung di browser, tanpa pustaka luar.
(function () {
  const enc = new TextEncoder(), dec = new TextDecoder();

  // ---------- ZIP (tanpa kompresi saat menulis) ----------
  const TABEL = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
  function crc32(b) { let c = 0xFFFFFFFF; for (let i = 0; i < b.length; i++) c = TABEL[(c ^ b[i]) & 255] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; }
  function zip(files, mime) {
    const bag = [], pusat = []; let off = 0;
    for (const f of files) {
      const nm = enc.encode(f.name), d = typeof f.data === 'string' ? enc.encode(f.data) : f.data, c = crc32(d);
      const h = new DataView(new ArrayBuffer(30));
      h.setUint32(0, 0x04034b50, true); h.setUint16(4, 20, true); h.setUint16(6, 0x0800, true); h.setUint16(12, 0x21, true);
      h.setUint32(14, c, true); h.setUint32(18, d.length, true); h.setUint32(22, d.length, true); h.setUint16(26, nm.length, true);
      bag.push(new Uint8Array(h.buffer), nm, d);
      const p = new DataView(new ArrayBuffer(46));
      p.setUint32(0, 0x02014b50, true); p.setUint16(4, 20, true); p.setUint16(6, 20, true); p.setUint16(8, 0x0800, true); p.setUint16(14, 0x21, true);
      p.setUint32(16, c, true); p.setUint32(20, d.length, true); p.setUint32(24, d.length, true); p.setUint16(28, nm.length, true); p.setUint32(42, off, true);
      pusat.push(new Uint8Array(p.buffer), nm);
      off += 30 + nm.length + d.length;
    }
    const besar = pusat.reduce((a, b) => a + b.length, 0), e = new DataView(new ArrayBuffer(22));
    e.setUint32(0, 0x06054b50, true); e.setUint16(8, files.length, true); e.setUint16(10, files.length, true); e.setUint32(12, besar, true); e.setUint32(16, off, true);
    return new Blob([...bag, ...pusat, new Uint8Array(e.buffer)], { type: mime });
  }
  async function unzip(buf) {
    const u = new Uint8Array(buf), v = new DataView(buf);
    let e = u.length - 22; while (e >= 0 && v.getUint32(e, true) !== 0x06054b50) e--;
    if (e < 0) throw new Error('File bukan dokumen Word (.docx).');
    const n = v.getUint16(e + 10, true), isi = {}; let p = v.getUint32(e + 16, true);
    for (let i = 0; i < n; i++) {
      const metode = v.getUint16(p + 10, true), uk = v.getUint32(p + 20, true), nl = v.getUint16(p + 28, true), xl = v.getUint16(p + 30, true), kl = v.getUint16(p + 32, true), lo = v.getUint32(p + 42, true);
      const nama = dec.decode(u.subarray(p + 46, p + 46 + nl)), mulai = lo + 30 + v.getUint16(lo + 26, true) + v.getUint16(lo + 28, true);
      isi[nama] = { metode, data: u.subarray(mulai, mulai + uk) }; p += 46 + nl + xl + kl;
    }
    return {
      async bytes(nama) {
        const f = isi[nama]; if (!f) return null; if (f.metode === 0) return f.data;
        const s = new Blob([f.data]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
        return new Uint8Array(await new Response(s).arrayBuffer());
      },
      async text(nama) { const b = await this.bytes(nama); return b ? dec.decode(b) : null; }
    };
  }

  const esc = s => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '');
  function unduh(blob, nama) { const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = nama.replace(/[\\/:*?"<>|]/g, '-'); document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 4000); }
  function dataUrlKeBytes(url) { const [kepala, b64] = url.split(','), bin = atob(b64), out = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i); return { bytes: out, ext: /png/.test(kepala) ? 'png' : /gif/.test(kepala) ? 'gif' : 'jpeg' }; }
  const ukuranGambar = url => new Promise(ok => { const i = new Image(); i.onload = () => ok([i.naturalWidth || 300, i.naturalHeight || 200]); i.onerror = () => ok([300, 200]); i.src = url; });

  // ---------- Word: tulis ----------
  // baris: [{t: teks, gaya: 'judul'|'tebal'|'catatan'|'', gambar: [dataUrl], lebar: cm}]
  async function buatDocx(baris) {
    const media = [], rels = [];
    let nId = 1;
    const run = (t, rpr) => `<w:r>${rpr ? `<w:rPr>${rpr}</w:rPr>` : ''}<w:t xml:space="preserve">${esc(t)}</w:t></w:r>`;
    const isi = [];
    for (const b of baris) {
      const rpr = b.gaya === 'judul' ? '<w:b/><w:sz w:val="32"/>' : b.gaya === 'tebal' ? '<w:b/>' : b.gaya === 'catatan' ? '<w:i/><w:color w:val="7F7F7F"/><w:sz w:val="18"/>' : '';
      let x = b.t ? run(b.t, rpr) : '';
      for (const g of (b.gambar || [])) {
        if (!g) continue;
        const { bytes, ext } = dataUrlKeBytes(g), [w, h] = await ukuranGambar(g), id = nId++;
        const maksCm = b.lebar || 9, cm = Math.min(maksCm, w / 37.8), cx = Math.round(cm * 360000), cy = Math.round(cx * h / w);
        media.push({ name: `word/media/g${id}.${ext}`, data: bytes });
        rels.push(`<Relationship Id="rIdG${id}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/g${id}.${ext}"/>`);
        x += `<w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="${cx}" cy="${cy}"/><wp:docPr id="${id}" name="Gambar ${id}"/>` +
          `<a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture">` +
          `<pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:nvPicPr><pic:cNvPr id="${id}" name="g${id}"/><pic:cNvPicPr/></pic:nvPicPr>` +
          `<pic:blipFill><a:blip r:embed="rIdG${id}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill>` +
          `<pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic>` +
          `</a:graphicData></a:graphic></wp:inline></w:drawing></w:r>`;
      }
      isi.push(`<w:p><w:pPr><w:spacing w:after="60"/></w:pPr>${x}</w:p>`);
    }
    const doc = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"><w:body>${isi.join('')}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1134" w:right="1134" w:bottom="1134" w:left="1134" w:header="709" w:footer="709" w:gutter="0"/></w:sectPr></w:body></w:document>`;
    return zip([
      { name: '[Content_Types].xml', data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="jpeg" ContentType="image/jpeg"/><Default Extension="png" ContentType="image/png"/><Default Extension="gif" ContentType="image/gif"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>' },
      { name: '_rels/.rels', data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>' },
      { name: 'word/document.xml', data: doc },
      { name: 'word/_rels/document.xml.rels', data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${rels.join('')}</Relationships>` },
      ...media
    ], 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
  }

  // ---------- Word: baca ----------
  // hasil: [{t: teks (dengan nomor/huruf daftar otomatis Word ditambahkan), img: [Blob]}]
  async function bacaDocx(file) {
    const z = await unzip(await file.arrayBuffer());
    const xml = await z.text('word/document.xml'); if (!xml) throw new Error('Isi dokumen Word tidak ditemukan.');
    const P = new DOMParser(), W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main', R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
    const relXml = await z.text('word/_rels/document.xml.rels'), rel = {};
    if (relXml) for (const r of P.parseFromString(relXml, 'application/xml').getElementsByTagName('Relationship')) rel[r.getAttribute('Id')] = r.getAttribute('Target');
    // jenis penomoran otomatis (angka / huruf)
    const fmt = {}; const numXml = await z.text('word/numbering.xml');
    if (numXml) {
      const nd = P.parseFromString(numXml, 'application/xml'), abs = {};
      for (const a of nd.getElementsByTagNameNS(W, 'abstractNum')) { const lv = {}; for (const l of a.getElementsByTagNameNS(W, 'lvl')) { const f = l.getElementsByTagNameNS(W, 'numFmt')[0]; lv[l.getAttributeNS(W, 'ilvl')] = f ? f.getAttributeNS(W, 'val') : 'decimal'; } abs[a.getAttributeNS(W, 'abstractNumId')] = lv; }
      for (const n of nd.getElementsByTagNameNS(W, 'num')) { const a = n.getElementsByTagNameNS(W, 'abstractNumId')[0]; if (a) fmt[n.getAttributeNS(W, 'numId')] = abs[a.getAttributeNS(W, 'val')] || {}; }
    }
    const doc = P.parseFromString(xml, 'application/xml'), body = doc.getElementsByTagNameNS(W, 'body')[0], out = [];
    const tipeGbr = n => /png$/i.test(n) ? 'image/png' : /gif$/i.test(n) ? 'image/gif' : 'image/jpeg';
    async function paragraf(p) {
      let t = ''; const img = [];
      for (const el of p.getElementsByTagName('*')) {
        if (el.namespaceURI === W && el.localName === 't') t += el.textContent;
        else if (el.namespaceURI === W && (el.localName === 'tab')) t += ' ';
        else if (el.namespaceURI === W && (el.localName === 'br')) t += '\n';
        else if (el.localName === 'blip' || el.localName === 'imagedata') {
          const id = el.getAttributeNS(R, 'embed') || el.getAttributeNS(R, 'id'), tgt = rel[id]; if (!tgt) continue;
          const b = await z.bytes('word/' + tgt.replace(/^\/?word\//, '').replace(/^\.\//, '')); if (b && !/\.(emf|wmf|svg)$/i.test(tgt)) img.push(new Blob([b], { type: tipeGbr(tgt) }));
        }
      }
      const np = p.getElementsByTagNameNS(W, 'numPr')[0];
      if (np) {
        const ni = np.getElementsByTagNameNS(W, 'numId')[0], il = np.getElementsByTagNameNS(W, 'ilvl')[0];
        const f = ((fmt[ni && ni.getAttributeNS(W, 'val')] || {})[il ? il.getAttributeNS(W, 'val') : '0']) || 'decimal';
        if (/letter/i.test(f) && !/^\s*[A-Fa-f]\s*[.)]/.test(t)) t = '§HURUF§ ' + t;          // pilihan jawaban bernomor otomatis
        else if (/decimal/i.test(f) && !/^\s*\d+\s*[.)]/.test(t)) t = '§NOMOR§ ' + t;      // soal bernomor otomatis
      }
      if (t.trim() || img.length) out.push({ t, img });
    }
    for (const el of body.children) {
      if (el.localName === 'p') await paragraf(el);
      else if (el.localName === 'tbl') for (const p of el.getElementsByTagNameNS(W, 'p')) await paragraf(p);
    }
    return out;
  }

  // ---------- Excel: tulis ----------
  // lembar: [{nama, baris: [[...]], lebar: [..], tebal: [indeks baris]}]
  function kolom(i) { let s = ''; i++; while (i > 0) { const m = (i - 1) % 26; s = String.fromCharCode(65 + m) + s; i = Math.floor((i - 1) / 26); } return s; }
  function buatXlsx(lembar) {
    const files = [], sheetsXml = [], relsXml = [], ct = [];
    lembar.forEach((L, li) => {
      const rows = L.baris.map((r, ri) => `<row r="${ri + 1}">` + r.map((v, ci) => {
        const ref = kolom(ci) + (ri + 1), s = (L.tebal || []).includes(ri) ? ' s="1"' : '';
        if (v === null || v === undefined || v === '') return `<c r="${ref}"${s}/>`;
        return typeof v === 'number' && isFinite(v) ? `<c r="${ref}"${s}><v>${v}</v></c>` : `<c r="${ref}" t="inlineStr"${s}><is><t xml:space="preserve">${esc(v)}</t></is></c>`;
      }).join('') + '</row>').join('');
      const cols = (L.lebar || []).length ? `<cols>${L.lebar.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join('')}</cols>` : '';
      files.push({ name: `xl/worksheets/sheet${li + 1}.xml`, data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetViews><sheetView workbookViewId="0"><pane ySplit="${L.beku || 0}" topLeftCell="A${(L.beku || 0) + 1}" state="${L.beku ? 'frozen' : 'split'}"/></sheetView></sheetViews>${cols}<sheetData>${rows}</sheetData></worksheet>`.replace(/<pane ySplit="0"[^>]*\/>/, '') });
      sheetsXml.push(`<sheet name="${esc(String(L.nama).slice(0, 31).replace(/[\\/?*[\]:]/g, '-'))}" sheetId="${li + 1}" r:id="rId${li + 1}"/>`);
      relsXml.push(`<Relationship Id="rId${li + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${li + 1}.xml"/>`);
      ct.push(`<Override PartName="/xl/worksheets/sheet${li + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`);
    });
    const n = lembar.length;
    return zip([
      { name: '[Content_Types].xml', data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${ct.join('')}</Types>` },
      { name: '_rels/.rels', data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>' },
      { name: 'xl/workbook.xml', data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${sheetsXml.join('')}</sheets></workbook>` },
      { name: 'xl/_rels/workbook.xml.rels', data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${relsXml.join('')}<Relationship Id="rId${n + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>` },
      { name: 'xl/styles.xml', data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="2"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/></cellXfs></styleSheet>' },
      ...files
    ], 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  }

  window.KBERKAS = { buatDocx, bacaDocx, buatXlsx, unduh, unzip };
})();
