// Draws a daily report as a picture, copies it so it can be pasted into WhatsApp (Ctrl+V),
// and falls back to saving the picture when the browser does not allow copying.
(function () {
  function drawReport(report) {
    var rows = report.rows, W = 900, pad = 36, headH = 110, rowH = 58, thH = 48;
    var noteLines = report.note ? 2 : 0;
    var H = headH + thH + rowH * rows.length + (report.total ? rowH : 0) + (noteLines ? 80 : 0) + 56;
    var scale = 2, c = document.createElement('canvas');
    c.width = W * scale; c.height = H * scale;
    var x = c.getContext('2d'); x.scale(scale, scale);
    var F = 'Segoe UI, Arial, sans-serif';
    x.fillStyle = '#FFFFFF'; x.fillRect(0, 0, W, H);
    x.fillStyle = '#0B1F3F'; x.fillRect(0, 0, W, headH);
    x.fillStyle = '#FFFFFF'; x.font = '700 30px ' + F; x.textBaseline = 'alphabetic';
    x.fillText('Empower Learn', pad, 50);
    x.font = '400 20px ' + F; x.fillStyle = '#C9D3E3';
    x.fillText(report.title + '  ·  ' + report.dateLabel, pad, 84);

    var cols = [pad, 400, 560, 730]; // name, joined, communicated, pending (right-aligned numbers)
    var ends = [null, 500, 670, W - pad];
    var y = headH;
    x.fillStyle = '#F1F4F9'; x.fillRect(0, y, W, thH);
    x.fillStyle = '#4B5563'; x.font = '700 15px ' + F;
    x.fillText('STAFF', cols[0], y + 30);
    var heads = ['JOINED TODAY', 'COMMUNICATED', 'PENDING'];
    for (var i = 0; i < 3; i++) { x.textAlign = 'right'; x.fillText(heads[i], ends[i + 1], y + 30); }
    x.textAlign = 'left'; y += thH;

    function row(r, bold, bg) {
      if (bg) { x.fillStyle = bg; x.fillRect(0, y, W, rowH); }
      x.fillStyle = '#1F2430'; x.font = (bold ? '700 ' : '600 ') + '22px ' + F;
      x.fillText(r.name, cols[0], y + 37);
      if (r.done === false) {
        x.fillStyle = '#9CA3AF'; x.font = 'italic 18px ' + F; x.textAlign = 'right';
        x.fillText('Not updated yet', ends[3], y + 36); x.textAlign = 'left';
      } else {
        x.textAlign = 'right';
        x.font = (bold ? '700 ' : '500 ') + '24px ' + F; x.fillStyle = '#1F2430';
        x.fillText(String(r.joined), ends[1], y + 37);
        x.fillText(String(r.communicated), ends[2], y + 37);
        x.fillStyle = r.pending > 0 ? '#B3392C' : '#2F7A4F'; x.font = '700 24px ' + F;
        x.fillText(String(r.pending), ends[3], y + 37);
        x.textAlign = 'left';
      }
      x.fillStyle = '#E3E6EB'; x.fillRect(0, y + rowH - 1, W, 1);
      y += rowH;
    }
    rows.forEach(function (r) { row(r, false, null); });
    if (report.total) row(report.total, true, '#F1F4F9');
    if (report.note) {
      y += 16; x.fillStyle = '#4B5563'; x.font = '700 15px ' + F; x.fillText('NOTE', pad, y + 14);
      x.fillStyle = '#1F2430'; x.font = '400 19px ' + F;
      var words = report.note.split(/\s+/), line = '', ly = y + 44, lines = 0;
      words.forEach(function (w) {
        var t = line ? line + ' ' + w : w;
        if (x.measureText(t).width > W - pad * 2 && line) { if (lines < 2) { x.fillText(line, pad, ly); ly += 26; } lines++; line = w; } else line = t;
      });
      if (line && lines < 2) x.fillText(line, pad, ly);
    }
    return c;
  }

  function toBlob(canvas) { return new Promise(function (res) { canvas.toBlob(res, 'image/png'); }); }
  function download(blob, name) {
    var a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
  }

  window.shareReportImage = async function (report, statusEl) {
    var say = function (m, ok) { if (statusEl) { statusEl.textContent = m; statusEl.style.color = ok ? 'var(--green)' : 'var(--red)'; } };
    try {
      var blob = await toBlob(drawReport(report));
      if (navigator.clipboard && window.ClipboardItem) {
        try {
          await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
          say('Image copied. Open the WhatsApp group and paste it (Ctrl+V).', true); return;
        } catch (e) { /* fall through to saving */ }
      }
      download(blob, 'daily-update-' + report.fileDate + '.png');
      say('Image saved to your Downloads. Attach it in the WhatsApp group.', true);
    } catch (e) { say('Could not make the image. Please try again.', false); }
  };
})();
