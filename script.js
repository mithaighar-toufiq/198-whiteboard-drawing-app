'use strict';
(function () {
  var LS_KEY = 'wb198_boards';
  var canvas = document.getElementById('board');
  var stage = document.getElementById('stage');
  var W = canvas.width, H = canvas.height;

  function makeStubCtx() {
    var noop = function () {};
    return {
      fillStyle: '#000', strokeStyle: '#000', lineWidth: 1, lineCap: 'round',
      lineJoin: 'round', globalAlpha: 1, font: '16px sans-serif',
      beginPath: noop, moveTo: noop, lineTo: noop, stroke: noop, fill: noop,
      fillRect: noop, clearRect: noop, rect: noop, arc: noop, closePath: noop,
      fillText: noop, drawImage: noop, save: noop, restore: noop,
      getImageData: function (x, y, w, h) {
        return { data: new Uint8ClampedArray(w * h * 4), width: w, height: h };
      },
      putImageData: noop
    };
  }
  var ctx = null;
  try { ctx = canvas.getContext('2d'); } catch (e) { ctx = null; }
  if (!ctx) ctx = makeStubCtx();

  var state = {
    tool: 'pen', color: '#111827', size: 4, opacity: 45,
    fillShape: false, zoom: 1, currentData: null
  };
  var undoStack = [], redoStack = [];
  var stubCounter = 0;
  var drawing = false, startX = 0, startY = 0, lastX = 0, lastY = 0;
  var baseCopy = null, panStart = null;

  function escapeHtml(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  var memoryBoards = null; // fallback when localStorage is unavailable (some file:// contexts)
  function storageGet() {
    try { var raw = localStorage.getItem(LS_KEY); return raw ? JSON.parse(raw) : []; }
    catch (e) { state.storageFallback = true; return memoryBoards ? memoryBoards.slice() : []; }
  }
  function storageSet(boards) {
    try { localStorage.setItem(LS_KEY, JSON.stringify(boards)); return true; }
    catch (e) {
      // Distinguish quota-full (storage exists but write failed) from unavailable:
      // probe with a tiny write; if that also fails, keep boards in memory for this session.
      try {
        localStorage.setItem(LS_KEY + '_probe', '1');
        localStorage.removeItem(LS_KEY + '_probe');
        return false; // storage works but is full
      } catch (e2) {
        state.storageFallback = true;
        memoryBoards = boards.slice();
        return true;
      }
    }
  }

  function snapshotData(type, quality) {
    try {
      var d = canvas.toDataURL(type || 'image/png', quality);
      if (d && d.length > 10) return d;
    } catch (e) { /* fall through */ }
    stubCounter += 1;
    return 'data:stub,' + stubCounter;
  }
  function paintBackground() {
    ctx.save(); ctx.globalAlpha = 1; ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, W, H); ctx.restore();
  }
  function restoreData(data) {
    state.currentData = data;
    if (!data || data.indexOf('data:stub') === 0) { paintBackground(); return; }
    var img = new Image();
    img.onload = function () {
      ctx.save(); ctx.globalAlpha = 1; ctx.clearRect(0, 0, W, H);
      ctx.drawImage(img, 0, 0, W, H); ctx.restore();
    };
    img.src = data;
  }
  function pushHistory() {
    undoStack.push(snapshotData());
    if (undoStack.length > 40) undoStack.shift();
    redoStack = [];
    updateUndoButtons();
  }
  function undo() {
    if (!undoStack.length) return false;
    redoStack.push(snapshotData());
    restoreData(undoStack.pop());
    updateUndoButtons();
    return true;
  }
  function redo() {
    if (!redoStack.length) return false;
    undoStack.push(snapshotData());
    restoreData(redoStack.pop());
    updateUndoButtons();
    return true;
  }
  function updateUndoButtons() {
    var u = document.getElementById('undoBtn'), r = document.getElementById('redoBtn');
    if (u) u.disabled = !undoStack.length;
    if (r) r.disabled = !redoStack.length;
  }

  function hexToRgba(hex) {
    var h = String(hex || '#000000').replace('#', '');
    if (h.length === 3) h = h.split('').map(function (c) { return c + c; }).join('');
    var n = parseInt(h, 16);
    if (isNaN(n)) return [0, 0, 0, 255];
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255, 255];
  }

  function floodFillAt(x, y, hex) {
    x = Math.floor(x); y = Math.floor(y);
    if (x < 0 || y < 0 || x >= W || y >= H) return false;
    var img;
    try { img = ctx.getImageData(0, 0, W, H); } catch (e) { return false; }
    var data = img.data;
    var target = hexToRgba(hex);
    var startIdx = (y * W + x) * 4;
    var sr = data[startIdx], sg = data[startIdx + 1], sb = data[startIdx + 2], sa = data[startIdx + 3];
    if (sr === target[0] && sg === target[1] && sb === target[2] && sa === 255) return false;
    var tol = 32;
    function matches(i) {
      return Math.abs(data[i] - sr) <= tol && Math.abs(data[i + 1] - sg) <= tol &&
             Math.abs(data[i + 2] - sb) <= tol && Math.abs(data[i + 3] - sa) <= tol;
    }
    var stack = [[x, y]];
    var seen = new Uint8Array(W * H);
    while (stack.length) {
      var p = stack.pop(), px = p[0], py = p[1];
      if (px < 0 || py < 0 || px >= W || py >= H) continue;
      var pos = py * W + px;
      if (seen[pos]) continue;
      seen[pos] = 1;
      var i = pos * 4;
      if (!matches(i)) continue;
      data[i] = target[0]; data[i + 1] = target[1]; data[i + 2] = target[2]; data[i + 3] = 255;
      stack.push([px + 1, py], [px - 1, py], [px, py + 1], [px, py - 1]);
    }
    try { ctx.putImageData(img, 0, 0); } catch (e) { return false; }
    return true;
  }

  function drawShape(type, x1, y1, x2, y2) {
    ctx.save();
    ctx.strokeStyle = state.color; ctx.fillStyle = state.color;
    ctx.lineWidth = state.size; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    ctx.globalAlpha = 1;
    ctx.beginPath();
    if (type === 'line') { ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke(); }
    else if (type === 'rect') {
      ctx.rect(Math.min(x1, x2), Math.min(y1, y2), Math.abs(x2 - x1), Math.abs(y2 - y1));
      if (state.fillShape) ctx.fill(); else ctx.stroke();
    } else if (type === 'circle') {
      var rx = Math.abs(x2 - x1) / 2, ry = Math.abs(y2 - y1) / 2;
      ctx.arc((x1 + x2) / 2, (y1 + y2) / 2, Math.max(rx, ry), 0, Math.PI * 2);
      if (state.fillShape) ctx.fill(); else ctx.stroke();
    } else if (type === 'arrow') {
      ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke();
      var ang = Math.atan2(y2 - y1, x2 - x1), head = Math.max(14, state.size * 4);
      ctx.beginPath();
      ctx.moveTo(x2, y2);
      ctx.lineTo(x2 - head * Math.cos(ang - Math.PI / 6), y2 - head * Math.sin(ang - Math.PI / 6));
      ctx.lineTo(x2 - head * Math.cos(ang + Math.PI / 6), y2 - head * Math.sin(ang + Math.PI / 6));
      ctx.closePath(); ctx.fill();
    }
    ctx.restore();
  }

  function placeText(x, y, text, sizePx) {
    var t = String(text || '').trim();
    if (!t) return false;
    ctx.save();
    ctx.fillStyle = state.color; ctx.globalAlpha = 1;
    ctx.font = 'bold ' + (sizePx || 32) + 'px Verdana, sans-serif';
    ctx.fillText(t.slice(0, 80), x, y);
    ctx.restore();
    return true;
  }

  function strokeSegment(x1, y1, x2, y2) {
    ctx.save();
    ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    if (state.tool === 'eraser') {
      ctx.strokeStyle = '#ffffff'; ctx.globalAlpha = 1; ctx.lineWidth = state.size * 3;
    } else if (state.tool === 'brush') {
      ctx.strokeStyle = state.color; ctx.globalAlpha = state.opacity / 100;
      ctx.lineWidth = state.size * 2.5;
    } else {
      ctx.strokeStyle = state.color; ctx.globalAlpha = 1; ctx.lineWidth = state.size;
    }
    ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke();
    ctx.restore();
  }

  function clearBoard() {
    pushHistory();
    paintBackground();
    state.currentData = snapshotData();
  }

  function saveBoard(name) {
    var boards = storageGet();
    var cleanName = String(name || '').trim().slice(0, 60) || ('Board ' + (boards.length + 1));
    var board = {
      id: 'b' + Date.now() + Math.floor(Math.random() * 1000),
      name: cleanName,
      data: snapshotData('image/jpeg', 0.85),
      ts: Date.now()
    };
    boards.unshift(board);
    if (!storageSet(boards)) return null;
    renderGallery();
    return board;
  }
  function loadBoard(id) {
    var boards = storageGet();
    for (var i = 0; i < boards.length; i++) {
      if (boards[i].id === id) { pushHistory(); restoreData(boards[i].data); return true; }
    }
    return false;
  }
  function deleteBoard(id) {
    var boards = storageGet().filter(function (b) { return b.id !== id; });
    var ok = storageSet(boards);
    renderGallery();
    return ok;
  }
  function exportDataURL() { return snapshotData('image/png'); }
  function download(dataUrl, filename) {
    var a = document.createElement('a');
    a.href = dataUrl; a.download = filename;
    document.body.appendChild(a); a.click(); a.remove();
  }

  function renderGallery() {
    var grid = document.getElementById('galleryGrid');
    var empty = document.getElementById('galleryEmpty');
    if (!grid) return;
    var boards = storageGet();
    if (empty) empty.style.display = boards.length ? 'none' : 'block';
    grid.innerHTML = boards.map(function (b) {
      var date = '';
      try { date = new Date(b.ts).toLocaleString(); } catch (e) { date = ''; }
      return '<div class="gcard"><img alt="Saved board thumbnail" src="' + escapeHtml(b.data) + '">' +
        '<div class="meta"><div class="name">' + escapeHtml(b.name) + '</div>' +
        '<div class="date">' + escapeHtml(date) + '</div>' +
        '<div class="actions">' +
        '<button type="button" data-act="load" data-id="' + escapeHtml(b.id) + '">Load</button>' +
        '<button type="button" data-act="png" data-id="' + escapeHtml(b.id) + '">PNG</button>' +
        '<button type="button" data-act="del" data-id="' + escapeHtml(b.id) + '">Delete</button>' +
        '</div></div></div>';
    }).join('');
  }

  function setTool(tool) {
    state.tool = tool;
    var btns = document.querySelectorAll('#toolGrid .tool');
    btns.forEach(function (b) { b.classList.toggle('active', b.getAttribute('data-tool') === tool); });
    canvas.classList.toggle('panning', tool === 'pan');
  }
  function setZoom(z) {
    state.zoom = Math.min(3, Math.max(0.2, z));
    canvas.style.width = Math.round(W * state.zoom) + 'px';
    canvas.style.height = Math.round(H * state.zoom) + 'px';
    var zv = document.getElementById('zoomVal');
    if (zv) zv.textContent = Math.round(state.zoom * 100) + '%';
  }
  function fitZoom() {
    var avail = (stage.clientWidth || 900) - 28;
    setZoom(Math.min(1, avail / W));
  }

  function boardPos(evt) {
    var rect = canvas.getBoundingClientRect();
    var scaleX = rect.width ? W / rect.width : 1;
    var scaleY = rect.height ? H / rect.height : 1;
    return { x: (evt.clientX - rect.left) * scaleX, y: (evt.clientY - rect.top) * scaleY };
  }
  function copyBase() {
    try {
      baseCopy = document.createElement('canvas');
      baseCopy.width = W; baseCopy.height = H;
      var bctx = baseCopy.getContext('2d');
      if (bctx) bctx.drawImage(canvas, 0, 0);
      else baseCopy = null;
    } catch (e) { baseCopy = null; }
  }

  canvas.addEventListener('pointerdown', function (evt) {
    var p = boardPos(evt);
    if (state.tool === 'pan') {
      panStart = { cx: evt.clientX, cy: evt.clientY, sl: stage.scrollLeft, st: stage.scrollTop };
      drawing = true; return;
    }
    if (state.tool === 'fill') { pushHistory(); floodFillAt(p.x, p.y, state.color); return; }
    if (state.tool === 'text') {
      var input = document.getElementById('textInput');
      var sizeSel = document.getElementById('textSize');
      var text = input ? input.value : '';
      if (!String(text).trim()) {
        var msg = document.getElementById('saveMsg');
        if (msg) msg.textContent = 'Type some text in the Text box first, then click the board.';
        return;
      }
      pushHistory();
      placeText(p.x, p.y, text, sizeSel ? parseInt(sizeSel.value, 10) : 32);
      return;
    }
    pushHistory();
    drawing = true; startX = lastX = p.x; startY = lastY = p.y;
    if (['line', 'rect', 'circle', 'arrow'].indexOf(state.tool) >= 0) copyBase();
    else strokeSegment(p.x, p.y, p.x + 0.01, p.y + 0.01);
    try { canvas.setPointerCapture(evt.pointerId); } catch (e) {}
  });
  canvas.addEventListener('pointermove', function (evt) {
    if (!drawing) return;
    if (state.tool === 'pan' && panStart) {
      stage.scrollLeft = panStart.sl - (evt.clientX - panStart.cx);
      stage.scrollTop = panStart.st - (evt.clientY - panStart.cy);
      return;
    }
    var p = boardPos(evt);
    if (['line', 'rect', 'circle', 'arrow'].indexOf(state.tool) >= 0) {
      if (baseCopy) { ctx.save(); ctx.globalAlpha = 1; ctx.drawImage(baseCopy, 0, 0); ctx.restore(); }
      drawShape(state.tool, startX, startY, p.x, p.y);
    } else {
      strokeSegment(lastX, lastY, p.x, p.y);
    }
    lastX = p.x; lastY = p.y;
  });
  function endStroke() { drawing = false; panStart = null; baseCopy = null; }
  canvas.addEventListener('pointerup', endStroke);
  canvas.addEventListener('pointercancel', endStroke);

  document.querySelectorAll('#toolGrid .tool').forEach(function (b) {
    b.addEventListener('click', function () { setTool(b.getAttribute('data-tool')); });
  });

  var palette = ['#111827', '#b91c1c', '#d97706', '#15803d', '#0f766e', '#1d4ed8', '#7c2d12', '#be185d', '#6b7280', '#ffffff'];
  var swWrap = document.getElementById('swatches');
  palette.forEach(function (c) {
    var b = document.createElement('button');
    b.type = 'button'; b.className = 'swatch' + (c === state.color ? ' active' : '');
    b.style.background = c; b.title = c; b.setAttribute('aria-label', 'Colour ' + c);
    b.addEventListener('click', function () {
      state.color = c;
      document.getElementById('colorInput').value = c;
      swWrap.querySelectorAll('.swatch').forEach(function (s) { s.classList.remove('active'); });
      b.classList.add('active');
    });
    swWrap.appendChild(b);
  });
  document.getElementById('colorInput').addEventListener('input', function (e) { state.color = e.target.value; });
  document.getElementById('sizeInput').addEventListener('input', function (e) {
    state.size = parseInt(e.target.value, 10);
    document.getElementById('sizeVal').textContent = state.size;
  });
  document.getElementById('opacityInput').addEventListener('input', function (e) {
    state.opacity = parseInt(e.target.value, 10);
    document.getElementById('opacityVal').textContent = state.opacity;
  });
  document.getElementById('fillShape').addEventListener('change', function (e) { state.fillShape = e.target.checked; });

  document.getElementById('undoBtn').addEventListener('click', undo);
  document.getElementById('redoBtn').addEventListener('click', redo);
  document.getElementById('clearBtn').addEventListener('click', clearBoard);
  document.getElementById('exportBtn').addEventListener('click', function () {
    download(exportDataURL(), 'whiteboard-198.png');
  });
  document.getElementById('zoomIn').addEventListener('click', function () { setZoom(state.zoom * 1.25); });
  document.getElementById('zoomOut').addEventListener('click', function () { setZoom(state.zoom / 1.25); });
  document.getElementById('zoomFit').addEventListener('click', fitZoom);
  document.getElementById('saveBtn').addEventListener('click', function () {
    var name = document.getElementById('boardName').value;
    var msg = document.getElementById('saveMsg');
    var board = saveBoard(name);
    if (board) {
      msg.textContent = 'Saved "' + board.name + '" to the gallery below.' +
        (state.storageFallback ? ' Note: browser storage is unavailable here, so saved boards last only for this session.' : '');
      document.getElementById('boardName').value = '';
    } else {
      msg.textContent = 'Could not save: browser storage is full or unavailable. Export PNG instead, or delete old boards.';
    }
  });
  document.getElementById('galleryGrid').addEventListener('click', function (evt) {
    var btn = evt.target.closest ? evt.target.closest('button[data-act]') : null;
    if (!btn) return;
    var id = btn.getAttribute('data-id'), act = btn.getAttribute('data-act');
    if (act === 'load') loadBoard(id);
    else if (act === 'del') deleteBoard(id);
    else if (act === 'png') {
      var boards = storageGet();
      for (var i = 0; i < boards.length; i++) {
        if (boards[i].id === id) download(boards[i].data, boards[i].name.replace(/[^\w-]+/g, '-') + '.jpg');
      }
    }
  });
  document.addEventListener('keydown', function (evt) {
    var tag = (evt.target && evt.target.tagName) || '';
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
    if ((evt.ctrlKey || evt.metaKey) && evt.key.toLowerCase() === 'z') {
      evt.preventDefault(); if (evt.shiftKey) redo(); else undo();
    } else if ((evt.ctrlKey || evt.metaKey) && evt.key.toLowerCase() === 'y') {
      evt.preventDefault(); redo();
    }
  });

  paintBackground();
  state.currentData = snapshotData();
  fitZoom();
  renderGallery();
  updateUndoButtons();

  window.WB = {
    state: state, setTool: setTool, setZoom: setZoom, undo: undo, redo: redo,
    clearBoard: clearBoard, saveBoard: saveBoard, loadBoard: loadBoard,
    deleteBoard: deleteBoard, listBoards: storageGet, exportDataURL: exportDataURL,
    floodFillAt: floodFillAt, placeText: placeText, drawShape: drawShape,
    strokeSegment: strokeSegment, pushHistory: pushHistory, escapeHtml: escapeHtml,
    historySizes: function () { return { undo: undoStack.length, redo: redoStack.length }; }
  };
})();
