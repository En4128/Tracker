// =============================================================================
// Multi-Format Export & Import (CSV, Excel .xlsx/.xls, PDF .pdf)
// =============================================================================
(function () {
  'use strict';

  function escapeCsvCell(value) {
    if (value === null || value === undefined) return '';
    const str = String(value);
    if (/[",\r\n]/.test(str)) {
      return `"${str.replace(/"/g, '""')}"`;
    }
    return str;
  }

  function downloadCsv(filename, headers, rows) {
    const lines = [headers.map(escapeCsvCell).join(',')];
    for (const row of rows) {
      lines.push(row.map(escapeCsvCell).join(','));
    }
    const csvContent = '\uFEFF' + lines.join('\r\n');
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  }

  function downloadExcel(filename, sheetName, headers, rows) {
    if (!window.XLSX) {
      throw new Error('Excel library (SheetJS) failed to load. Check your internet connection.');
    }
    const aoa = [headers, ...rows];
    const ws = window.XLSX.utils.aoa_to_sheet(aoa);
    const wb = window.XLSX.utils.book_new();
    window.XLSX.utils.book_append_sheet(wb, ws, sheetName || 'Data');
    window.XLSX.writeFile(wb, filename);
  }

  function downloadPdf(filename, title, headers, rows) {
    if (!window.jspdf || !window.jspdf.jsPDF) {
      throw new Error('PDF library (jsPDF) failed to load. Check your internet connection.');
    }
    const { jsPDF } = window.jspdf;
    const doc = new jsPDF({ orientation: 'landscape', unit: 'pt', format: 'a4' });
    if (typeof doc.autoTable !== 'function') {
      throw new Error('PDF table plugin (jsPDF-AutoTable) failed to load.');
    }

    doc.setFontSize(14);
    doc.text(title || 'Export', 40, 36);

    doc.autoTable({
      head: [headers],
      body: rows.map((r) => r.map((c) => (c === null || c === undefined ? '' : String(c)))),
      startY: 50,
      styles: { fontSize: 8, cellPadding: 4 },
      headStyles: { fillColor: [37, 99, 235], textColor: 255 }
    });

    doc.save(filename);
  }

  /**
   * Parses CSV text into an array of row arrays, handling quoted fields,
   * escaped quotes (""), and CRLF / LF line endings.
   */
  function parseCsv(text) {
    const cleanText = String(text || '').replace(/^\uFEFF/, '');
    const rows = [];
    let currentRow = [];
    let currentCell = '';
    let inQuotes = false;

    for (let i = 0; i < cleanText.length; i++) {
      const ch = cleanText[i];
      const next = cleanText[i + 1];

      if (inQuotes) {
        if (ch === '"' && next === '"') {
          currentCell += '"';
          i++;
        } else if (ch === '"') {
          inQuotes = false;
        } else {
          currentCell += ch;
        }
      } else {
        if (ch === '"') {
          inQuotes = true;
        } else if (ch === ',') {
          currentRow.push(currentCell);
          currentCell = '';
        } else if (ch === '\r' && next === '\n') {
          currentRow.push(currentCell);
          rows.push(currentRow);
          currentRow = [];
          currentCell = '';
          i++;
        } else if (ch === '\n' || ch === '\r') {
          currentRow.push(currentCell);
          rows.push(currentRow);
          currentRow = [];
          currentCell = '';
        } else {
          currentCell += ch;
        }
      }
    }

    if (currentCell.length > 0 || currentRow.length > 0) {
      currentRow.push(currentCell);
      rows.push(currentRow);
    }

    return rows.filter((r) => r.some((cell) => cell.trim() !== ''));
  }

  async function parseExcelFile(file) {
    if (!window.XLSX) {
      throw new Error('Excel library (SheetJS) failed to load. Check your internet connection.');
    }
    const buf = await file.arrayBuffer();
    const wb = window.XLSX.read(buf, { type: 'array', cellDates: false });
    const firstSheetName = wb.SheetNames[0];
    if (!firstSheetName) return [];
    const ws = wb.Sheets[firstSheetName];
    const rows = window.XLSX.utils.sheet_to_json(ws, { header: 1, raw: false, defval: '' });
    return rows
      .map((r) => r.map((c) => (c === null || c === undefined ? '' : String(c).trim())))
      .filter((r) => r.some((cell) => cell !== ''));
  }

  /**
   * Extracts tabular rows from a PDF using pdf.js text coordinates.
   * Groups text items by Y coordinate into lines, then aligns cells to
   * detected header column X positions so empty cells are preserved.
   */
  async function parsePdfFile(file, expectedHeaders) {
    if (!window.pdfjsLib) {
      throw new Error('PDF reader library (pdf.js) failed to load. Check your internet connection.');
    }
    if (!window.pdfjsLib.GlobalWorkerOptions.workerSrc) {
      window.pdfjsLib.GlobalWorkerOptions.workerSrc =
        'https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/build/pdf.worker.min.js';
    }

    const buf = await file.arrayBuffer();
    const pdf = await window.pdfjsLib.getDocument({ data: buf }).promise;
    const allLines = [];

    for (let pageNum = 1; pageNum <= pdf.numPages; pageNum++) {
      const page = await pdf.getPage(pageNum);
      const textContent = await page.getTextContent();
      const yBuckets = [];

      for (const item of textContent.items) {
        const str = (item.str || '').trim();
        if (!str) continue;
        const x = item.transform[4];
        const y = item.transform[5];

        let bucket = yBuckets.find((b) => Math.abs(b.y - y) <= 3);
        if (!bucket) {
          bucket = { y, items: [] };
          yBuckets.push(bucket);
        }
        bucket.items.push({ x, str });
      }

      // Top-to-bottom on page
      yBuckets.sort((a, b) => b.y - a.y);
      for (const bucket of yBuckets) {
        bucket.items.sort((a, b) => a.x - b.x);
        allLines.push(bucket.items);
      }
    }

    // Find the header line matching expectedHeaders[0]..[2]
    const norm = (s) => s.toLowerCase().replace(/\s+/g, '_');
    let headerIdx = -1;
    let colPositions = null;

    for (let i = 0; i < allLines.length; i++) {
      const lineItems = allLines[i];
      const joined = lineItems.map((it) => norm(it.str));
      if (
        expectedHeaders.length >= 2 &&
        joined.includes(norm(expectedHeaders[0])) &&
        joined.includes(norm(expectedHeaders[1]))
      ) {
        headerIdx = i;
        // Map each expected header to its X coordinate
        colPositions = expectedHeaders.map((h) => {
          const match = lineItems.find((it) => norm(it.str) === norm(h));
          return match ? match.x : null;
        });
        break;
      }
    }

    if (headerIdx === -1 || !colPositions) {
      // Fallback: return raw lines as arrays
      return allLines.map((line) => line.map((it) => it.str));
    }

    const resultRows = [expectedHeaders.slice()];
    const validCols = colPositions
      .map((x, idx) => ({ x, idx }))
      .filter((c) => c.x !== null);

    for (let i = headerIdx + 1; i < allLines.length; i++) {
      const lineItems = allLines[i];
      // Skip repeated headers on subsequent PDF pages
      const joined = lineItems.map((it) => norm(it.str));
      if (
        joined.includes(norm(expectedHeaders[0])) &&
        joined.includes(norm(expectedHeaders[1]))
      ) {
        continue;
      }

      const row = new Array(expectedHeaders.length).fill('');
      for (const item of lineItems) {
        // Assign to nearest column X
        let bestIdx = 0;
        let bestDist = Infinity;
        for (const col of validCols) {
          const dist = Math.abs(item.x - col.x);
          if (dist < bestDist) {
            bestDist = dist;
            bestIdx = col.idx;
          }
        }
        row[bestIdx] = row[bestIdx] ? `${row[bestIdx]} ${item.str}` : item.str;
      }

      if (row.some((c) => c !== '')) {
        resultRows.push(row);
      }
    }

    return resultRows;
  }

  /**
   * Normalizes dates from CSV / Excel / PDF (e.g. "2026-11-29", "11/29/2026", "2026/11/29")
   * into "YYYY-MM-DD". Returns '' if invalid.
   */
  function normalizeDateInput(val) {
    const s = String(val || '').trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
    const slashYMD = s.match(/^(\d{4})\/(\d{1,2})\/(\d{1,2})$/);
    if (slashYMD) {
      return `${slashYMD[1]}-${slashYMD[2].padStart(2, '0')}-${slashYMD[3].padStart(2, '0')}`;
    }
    const slashMDY = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2,4})$/);
    if (slashMDY) {
      let year = slashMDY[3];
      if (year.length === 2) year = (Number(year) >= 70 ? '19' : '20') + year;
      return `${year}-${slashMDY[1].padStart(2, '0')}-${slashMDY[2].padStart(2, '0')}`;
    }
    return s;
  }

  /**
   * Normalizes times like "9:05", "09:05:00", "2:30 PM" into "HH:MM".
   */
  function normalizeTimeInput(val) {
    const s = String(val || '').trim();
    const ampm = s.match(/^(\d{1,2}):(\d{2})(?::\d{2})?\s*(AM|PM)$/i);
    if (ampm) {
      let h = Number(ampm[1]);
      const m = ampm[2];
      const mer = ampm[3].toUpperCase();
      if (mer === 'PM' && h < 12) h += 12;
      if (mer === 'AM' && h === 12) h = 0;
      return `${String(h).padStart(2, '0')}:${m}`;
    }
    const hms = s.match(/^(\d{1,2}):(\d{2})(?::\d{2})?$/);
    if (hms) {
      return `${hms[1].padStart(2, '0')}:${hms[2]}`;
    }
    return s;
  }

  async function parseImportFile(file, expectedHeaders) {
    const name = (file.name || '').toLowerCase();
    if (name.endsWith('.xlsx') || name.endsWith('.xls')) {
      return parseExcelFile(file);
    }
    if (name.endsWith('.pdf')) {
      return parsePdfFile(file, expectedHeaders);
    }
    const text = await file.text();
    return parseCsv(text);
  }

  window.TrackerCSV = {
    downloadCsv,
    downloadExcel,
    downloadPdf,
    parseCsv,
    parseImportFile,
    normalizeDateInput,
    normalizeTimeInput
  };
})();
