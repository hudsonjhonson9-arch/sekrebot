/* Stitch Arsip Digital — Kertas Kerja PKS (peta-ekonomi parity) */
(function (w, d) {
  'use strict';

  const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
  const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ESC[c]);
  const rupiah = (n) => 'Rp ' + (Number(n) || 0).toLocaleString('id-ID');

  let _tahunList = [];
  let _tahun = null;
  let _tree = [];
  let _loaded = false;
  const _openNodes = new Set();

  function todayIso() {
    const now = new Date();
    const y = now.getFullYear();
    const m = String(now.getMonth() + 1).padStart(2, '0');
    const dd = String(now.getDate()).padStart(2, '0');
    return `${y}-${m}-${dd}`;
  }

  function periodStatus(p) {
    if (p.doc_id) return 'terpenuhi';
    if (p.is_wajib === false) return 'opsional';
    if (p.deadline && p.deadline < todayIso()) return 'terlambat';
    return 'menunggu';
  }

  function outputStats(o) {
    const wajib = (o.periods || []).filter((p) => p.is_wajib !== false);
    const terpenuhi = wajib.filter((p) => !!p.doc_id).length;
    const terlambat = wajib.filter((p) => periodStatus(p) === 'terlambat').length;
    return { total: wajib.length, terpenuhi, terlambat };
  }

  async function init(force = false) {
    if (_loaded && !force) return;
    const body = d.getElementById('kkTreeContainer');
    if (body) body.innerHTML = '<div class="py-10 text-center text-xs text-on-surface-variant">Memuat Kertas Kerja PKS dari database...</div>';

    try {
      const r = await fetch('/api/stitch/pks/tahun');
      const j = await r.json().catch(() => ({}));
      _tahunList = Array.isArray(j.tahun) && j.tahun.length ? j.tahun : [new Date().getFullYear()];
      if (!_tahun || !_tahunList.includes(_tahun)) _tahun = _tahunList[0];

      const sel = d.getElementById('kkTahunSelect');
      if (sel) {
        const sorted = [..._tahunList].sort((a, b) => b - a);
        sel.innerHTML = sorted.map((y) => `<option value="${y}" ${y === _tahun ? 'selected' : ''}>Tahun ${y}</option>`).join('');
        if (w.StitchPicker) {
          w.StitchPicker.enhanceSelect?.(sel);
          w.StitchPicker.refresh?.(sel);
        }
      }
      await loadTree(_tahun);
      _loaded = true;
    } catch (err) {
      if (body) body.innerHTML = `<div class="py-10 text-center text-xs text-rose-600 font-semibold">Gagal memuat Kertas Kerja: ${esc(err.message)}</div>`;
    }
  }

  async function loadTree(tahun) {
    _tahun = Number(tahun) || new Date().getFullYear();
    const body = d.getElementById('kkTreeContainer');
    if (body) body.innerHTML = `<div class="py-10 text-center text-xs text-on-surface-variant">Memuat Kertas Kerja tahun ${_tahun}...</div>`;
    try {
      const r = await fetch(`/api/stitch/pks/tree?tahun=${encodeURIComponent(_tahun)}`);
      const j = await r.json().catch(() => ({}));
      if (!r.ok || j.ok === false) throw new Error(j.message || `HTTP ${r.status}`);
      _tree = Array.isArray(j.tree) ? j.tree : [];
      // Default buka program & kegiatan pertama agar langsung informatif
      if (_openNodes.size === 0 && _tree.length) {
        _tree.forEach((p) => {
          _openNodes.add(`p-${p.id}`);
          (p.kegiatan || []).slice(0, 2).forEach((k) => _openNodes.add(`k-${k.id}`));
        });
      }
      render();
    } catch (err) {
      if (body) body.innerHTML = `<div class="py-10 text-center text-xs text-rose-600 font-semibold">${esc(err.message)}</div>`;
    }
  }

  function toggleNode(key) {
    if (_openNodes.has(key)) _openNodes.delete(key);
    else _openNodes.add(key);
    render();
  }

  function expandAll(expand) {
    _openNodes.clear();
    if (expand) {
      _tree.forEach((p) => {
        _openNodes.add(`p-${p.id}`);
        (p.kegiatan || []).forEach((k) => {
          _openNodes.add(`k-${k.id}`);
          (k.subkegiatan || []).forEach((s) => _openNodes.add(`s-${s.id}`));
        });
      });
    }
    render();
  }

  function render() {
    const container = d.getElementById('kkTreeContainer');
    if (!container) return;

    const q = (d.getElementById('kkSearchInput')?.value || '').toLowerCase().trim();
    const filter = (d.getElementById('kkStatusFilter')?.value || '').trim();

    let totalOutput = 0;
    let totalWajib = 0;
    let totalTerpenuhi = 0;
    let totalTerlambat = 0;

    _tree.forEach((p) => (p.kegiatan || []).forEach((k) => (k.subkegiatan || []).forEach((s) => (s.outputs || []).forEach((o) => {
      totalOutput++;
      const st = outputStats(o);
      totalWajib += st.total;
      totalTerpenuhi += st.terpenuhi;
      totalTerlambat += st.terlambat;
    }))));

    const pct = totalWajib > 0 ? Math.round((totalTerpenuhi / totalWajib) * 100) : 0;
    const setTxt = (id, v) => { const el = d.getElementById(id); if (el) el.textContent = v; };
    setTxt('kkStatOutput', String(totalOutput));
    setTxt('kkStatTerpenuhi', `${totalTerpenuhi} / ${totalWajib}`);
    setTxt('kkStatTerlambat', String(totalTerlambat));
    setTxt('kkStatPersen', `${pct}%`);

    if (!_tree.length) {
      container.innerHTML = `<div class="py-12 text-center text-xs text-on-surface-variant">Belum ada struktur Program / Kertas Kerja untuk tahun <b>${_tahun}</b>.</div>`;
      return;
    }

    const matchOutput = (o, subText) => {
      const st = outputStats(o);
      if (filter === 'terlambat' && st.terlambat === 0) return false;
      if (filter === 'belum' && st.total > 0 && st.terpenuhi >= st.total) return false;
      if (filter === 'lengkap' && !(st.total > 0 && st.terpenuhi >= st.total)) return false;
      if (q) {
        const hay = `${subText} ${o.nama || ''} ${o.indikator || ''} ${o.pic_nama || ''} ${o.pic_unit || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    };

    const htmlParts = [];
    _tree.forEach((p) => {
      const pKey = `p-${p.id}`;
      const pOpen = _openNodes.has(pKey) || !!q || !!filter;
      const kegHtml = [];

      (p.kegiatan || []).forEach((k) => {
        const kKey = `k-${k.id}`;
        const kOpen = _openNodes.has(kKey) || !!q || !!filter;
        const subHtml = [];

        (k.subkegiatan || []).forEach((s) => {
          const subText = `${p.kode} ${p.nama} ${k.kode} ${k.nama} ${s.kode} ${s.nama} ${s.indikator || ''}`;
          const outs = (s.outputs || []).filter((o) => matchOutput(o, subText));
          const subMatchesDirectly = q && subText.toLowerCase().includes(q) && !filter;
          if (!outs.length && (q || filter) && !subMatchesDirectly) return;

          const sKey = `s-${s.id}`;
          const sOpen = _openNodes.has(sKey) || !!q || !!filter;
          const sStats = outs.reduce((acc, o) => {
            const st = outputStats(o);
            acc.t += st.total; acc.ok += st.terpenuhi; acc.late += st.terlambat;
            return acc;
          }, { t: 0, ok: 0, late: 0 });

          const outputsHtml = outs.length ? outs.map((o) => {
            const st = outputStats(o);
            const oPct = st.total > 0 ? Math.round((st.terpenuhi / st.total) * 100) : 0;
            const periodsHtml = (o.periods || []).map((pr) => {
              const pst = periodStatus(pr);
              const chipCls = pst === 'terpenuhi'
                ? 'bg-emerald-50 border-emerald-200 text-emerald-800 dark:bg-emerald-950/40 dark:border-emerald-800 dark:text-emerald-300'
                : pst === 'terlambat'
                  ? 'bg-rose-50 border-rose-200 text-rose-800 dark:bg-rose-950/40 dark:border-rose-800 dark:text-rose-300'
                  : 'bg-surface-container-low border-outline-variant/30 text-on-surface-variant';
              const icon = pst === 'terpenuhi' ? 'check_circle' : pst === 'terlambat' ? 'warning' : 'schedule';
              const linkAttr = pr.doc_url
                ? `href="${esc(pr.doc_url)}" target="_blank" rel="noopener noreferrer"`
                : '';
              const tag = pr.doc_url ? 'a' : 'div';
              return `
                <${tag} ${linkAttr} class="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-[11px] ${chipCls} ${pr.doc_url ? 'hover:opacity-80 cursor-pointer' : ''}" title="${esc(pr.doc_judul || (pr.deadline ? 'Batas: ' + pr.deadline : ''))}">
                  <span class="material-symbols-outlined text-[14px]">${icon}</span>
                  <span class="font-semibold">${esc(pr.periode_label || 'P' + pr.periode)}</span>
                  ${pr.deadline && !pr.doc_id ? `<span class="font-mono text-[10px] opacity-75">${esc(pr.deadline)}</span>` : ''}
                  ${pr.doc_url ? '<span class="material-symbols-outlined text-[13px]">open_in_new</span>' : ''}
                </${tag}>
              `;
            }).join('');

            return `
              <div class="p-3 rounded-xl bg-surface-container-lowest border border-outline-variant/25 flex flex-col gap-2">
                <div class="flex items-start justify-between gap-3 flex-wrap">
                  <div class="min-w-0 flex-1">
                    <div class="text-xs font-bold text-on-surface">${esc(o.nama)}</div>
                    ${o.indikator ? `<div class="text-[11px] text-on-surface-variant mt-0.5">${esc(o.indikator)}</div>` : ''}
                    <div class="flex items-center gap-2 flex-wrap mt-1 text-[11px] text-on-surface-variant">
                      ${o.pic_nama ? `<span class="inline-flex items-center gap-1 font-medium text-on-surface"><span class="material-symbols-outlined text-[13px] text-primary">person</span>${esc(o.pic_nama)}</span>` : ''}
                      ${o.pic_unit ? `<span>• ${esc(o.pic_unit)}</span>` : ''}
                      ${o.frekuensi ? `<span class="font-mono uppercase text-[10px] px-1.5 py-0.5 rounded bg-surface-container">${esc(o.frekuensi)}</span>` : ''}
                    </div>
                  </div>
                  <div class="flex items-center gap-2 shrink-0">
                    <span class="font-mono tabular-nums text-[11px] font-bold ${st.late > 0 ? 'text-rose-600' : (oPct === 100 && st.total > 0 ? 'text-emerald-600' : 'text-on-surface-variant')}">${st.terpenuhi}/${st.total} (${oPct}%)</span>
                  </div>
                </div>
                <div class="flex flex-wrap gap-1.5">${periodsHtml || '<span class="text-[11px] text-slate-400">Belum ada jadwal periode.</span>'}</div>
              </div>
            `;
          }).join('') : '<div class="text-[11px] text-slate-400 italic px-1">Belum ada output kertas kerja pada sub kegiatan ini.</div>';

          subHtml.push(`
            <div class="border border-outline-variant/25 rounded-xl bg-surface-container-low/40 overflow-hidden">
              <button type="button" onclick="window.ArsipKertasKerja?.toggleNode('${sKey}')" class="w-full px-3.5 py-2.5 flex items-center justify-between gap-2 text-left hover:bg-surface-container-low transition-colors cursor-pointer">
                <div class="flex items-center gap-2 min-w-0">
                  <span class="material-symbols-outlined text-[17px] text-on-surface-variant shrink-0">${sOpen ? 'expand_more' : 'chevron_right'}</span>
                  <span class="font-mono text-[11px] font-bold text-primary shrink-0">${esc(s.kode)}</span>
                  <span class="text-xs font-semibold text-on-surface truncate">${esc(s.nama)}</span>
                </div>
                <div class="flex items-center gap-2 shrink-0 font-mono tabular-nums text-[11px]">
                  ${Number(s.pagu) > 0 ? `<span class="hidden sm:inline text-on-surface-variant">${rupiah(s.pagu)}</span>` : ''}
                  <span class="px-2 py-0.5 rounded-md font-bold ${sStats.late > 0 ? 'bg-rose-100 text-rose-700' : 'bg-surface-container text-on-surface'}">${sStats.ok}/${sStats.t}</span>
                </div>
              </button>
              ${sOpen ? `<div class="px-3.5 pb-3 pt-1 flex flex-col gap-2 border-t border-outline-variant/20">${outputsHtml}</div>` : ''}
            </div>
          `);
        });

        if (!subHtml.length && (q || filter)) return;
        kegHtml.push(`
          <div class="border-l-2 border-primary/25 pl-3 flex flex-col gap-2">
            <button type="button" onclick="window.ArsipKertasKerja?.toggleNode('${kKey}')" class="flex items-center gap-2 text-left py-1 hover:text-primary transition-colors cursor-pointer">
              <span class="material-symbols-outlined text-[18px] text-on-surface-variant shrink-0">${kOpen ? 'expand_more' : 'chevron_right'}</span>
              <span class="font-mono text-[11px] font-bold text-on-surface-variant shrink-0">${esc(k.kode)}</span>
              <span class="text-xs font-bold text-on-surface">${esc(k.nama)}</span>
            </button>
            ${kOpen ? `<div class="flex flex-col gap-2">${subHtml.join('')}</div>` : ''}
          </div>
        `);
      });

      if (!kegHtml.length && (q || filter)) return;
      htmlParts.push(`
        <div class="rounded-2xl bg-surface-container-lowest border border-outline-variant/30 shadow-xs overflow-hidden">
          <button type="button" onclick="window.ArsipKertasKerja?.toggleNode('${pKey}')" class="w-full px-4 py-3 bg-surface-container-low/60 flex items-center justify-between gap-2 text-left hover:bg-surface-container-low transition-colors cursor-pointer">
            <div class="flex items-center gap-2.5 min-w-0">
              <span class="material-symbols-outlined text-[20px] text-primary shrink-0">${pOpen ? 'folder_open' : 'folder'}</span>
              <span class="font-mono text-xs font-bold text-primary shrink-0">${esc(p.kode)}</span>
              <span class="text-xs sm:text-sm font-bold text-on-surface truncate">${esc(p.nama)}</span>
            </div>
            <span class="material-symbols-outlined text-[18px] text-on-surface-variant shrink-0">${pOpen ? 'expand_less' : 'expand_more'}</span>
          </button>
          ${pOpen ? `<div class="p-4 flex flex-col gap-3">${kegHtml.join('') || '<div class="text-xs text-slate-400">Belum ada kegiatan.</div>'}</div>` : ''}
        </div>
      `);
    });

    container.innerHTML = htmlParts.length
      ? htmlParts.join('')
      : '<div class="py-12 text-center text-xs text-on-surface-variant">Tidak ada Kertas Kerja yang cocok dengan pencarian atau filter.</div>';
  }

  w.ArsipKertasKerja = {
    init,
    loadTree,
    render,
    toggleNode,
    expandAll,
  };
})(window, document);
