// State
let state = { imageDataUrl: null, colors: [], editMode: false };

// Utils
function rgbToHex(r, g, b) {
  return '#' + [r, g, b].map(function(x) { return Math.round(x).toString(16).padStart(2, '0'); }).join('');
}
function distSq(a, b) {
  return (a[0]-b[0])*(a[0]-b[0]) + (a[1]-b[1])*(a[1]-b[1]) + (a[2]-b[2])*(a[2]-b[2]);
}

// Persistence
var STORAGE_KEY = 'palette-tool-state';
function saveState() { localStorage.setItem(STORAGE_KEY, JSON.stringify(state)); }
function loadState() {
  var saved = localStorage.getItem(STORAGE_KEY);
  if (saved) { try { state = JSON.parse(saved); return true; } catch(e) {} }
  return false;
}

// DOM refs
var uploadZone = document.getElementById('upload-zone');
var fileInput = document.getElementById('file-input');
var uploadThumb = document.getElementById('upload-thumb');
var uploadPreview = document.getElementById('upload-preview');
var paletteCard = document.getElementById('palette-card');
var loadingMsg = document.getElementById('loading-msg');
var paletteRow = document.getElementById('palette-row');
var hexLabels = document.getElementById('hex-labels');
var exportCard = document.getElementById('export-card');
var editToggle = document.getElementById('edit-toggle');
var addSwatchBtn = document.getElementById('add-swatch');
var exportBoth = document.getElementById('export-both');
var exportPalette = document.getElementById('export-palette');
var hiddenCanvas = document.getElementById('hidden-canvas');

// Image upload
function handleImage(file) {
  if (!file.type.startsWith('image/')) { alert('请上传图片文件（JPG、PNG、WebP、GIF）'); return; }
  var reader = new FileReader();
  reader.onload = function(e) {
    state.imageDataUrl = e.target.result;
    uploadThumb.src = state.imageDataUrl;
    uploadPreview.style.display = 'block';
    paletteCard.style.display = 'block';
    exportCard.style.display = 'block';
    extractColors(state.imageDataUrl);
    saveState();
  };
  reader.readAsDataURL(file);
}

uploadZone.addEventListener('click', function() { fileInput.click(); });
uploadZone.addEventListener('dragover', function(e) { e.preventDefault(); uploadZone.classList.add('drag-over'); });
uploadZone.addEventListener('dragleave', function() { uploadZone.classList.remove('drag-over'); });
uploadZone.addEventListener('drop', function(e) {
  e.preventDefault();
  uploadZone.classList.remove('drag-over');
  var file = e.dataTransfer.files[0];
  if (file && file.type.startsWith('image/')) handleImage(file);
});
fileInput.addEventListener('change', function() {
  if (fileInput.files[0]) handleImage(fileInput.files[0]);
});

// Color extraction via K-means
function extractColors(imageDataUrl) {
  loadingMsg.style.display = 'block';
  paletteRow.style.display = 'none';
  hexLabels.style.display = 'none';

  var img = new Image();
  img.onload = function() {
    var maxDim = 100;
    var w = img.width, h = img.height;
    if (w > h && w > maxDim) { h = Math.round(h * maxDim / w); w = maxDim; }
    else if (h > maxDim) { w = Math.round(w * maxDim / h); h = maxDim; }
    hiddenCanvas.width = w;
    hiddenCanvas.height = h;
    var ctx = hiddenCanvas.getContext('2d');
    ctx.drawImage(img, 0, 0, w, h);
    var imageData = ctx.getImageData(0, 0, w, h);
    var pixels = [];
    for (var i = 0; i < imageData.data.length; i += 4) {
      pixels.push([imageData.data[i], imageData.data[i+1], imageData.data[i+2]]);
    }
    var result = kmeansExtract(pixels, 8);
    state.colors = result.map(function(c) { return { hex: rgbToHex(c[0], c[1], c[2]) }; });

    loadingMsg.style.display = 'none';
    paletteRow.style.display = 'flex';
    hexLabels.style.display = 'flex';
    renderPalette();
    saveState();
  };
  img.src = imageDataUrl;
}

function kmeansExtract(pixels, maxK) {
  var results = [];
  for (var k = 2; k <= Math.min(maxK, pixels.length); k++) {
    results.push(runKmeans(pixels, k));
  }
  var best = results[0], bestDrop = 0;
  for (var i = 1; i < results.length; i++) {
    var drop = results[i-1].wcss - results[i].wcss;
    if (drop > bestDrop) { bestDrop = drop; best = results[i]; }
  }
  return best.centroids
    .map(function(c, i) { return { color: c, size: best.sizes[i] }; })
    .sort(function(a, b) { return b.size - a.size; })
    .map(function(x) { return x.color; });
}

function runKmeans(pixels, k) {
  var centroids = [], used = {};
  while (centroids.length < k) {
    var idx = Math.floor(Math.random() * pixels.length);
    if (!used[idx]) { used[idx] = true; centroids.push(pixels[idx].slice()); }
  }
  var assignments = new Array(pixels.length);
  var prevWCSS = Infinity, finalSizes = new Array(k).fill(0);

  for (var iter = 0; iter < 10; iter++) {
    var wcss = 0;
    var sizes = new Array(k).fill(0);
    for (var i = 0; i < pixels.length; i++) {
      var minDist = Infinity, minIdx = 0;
      for (var j = 0; j < k; j++) {
        var d = distSq(pixels[i], centroids[j]);
        if (d < minDist) { minDist = d; minIdx = j; }
      }
      assignments[i] = minIdx;
      wcss += minDist;
      sizes[minIdx]++;
    }
    if (Math.abs(prevWCSS - wcss) < 1) { finalSizes = sizes; break; }
    prevWCSS = wcss;
    finalSizes = sizes;

    var sums = [];
    for (var s = 0; s < k; s++) sums.push([0,0,0]);
    for (var p = 0; p < pixels.length; p++) {
      var c = assignments[p];
      sums[c][0] += pixels[p][0]; sums[c][1] += pixels[p][1]; sums[c][2] += pixels[p][2];
    }
    for (var jj = 0; jj < k; jj++) {
      if (finalSizes[jj] > 0) centroids[jj] = sums[jj].map(function(v) { return Math.round(v / finalSizes[jj]); });
    }
  }
  return { centroids: centroids, sizes: finalSizes, wcss: prevWCSS };
}

// Palette rendering
var dragSrcIndex = null;

function renderPalette() {
  paletteRow.innerHTML = '';
  hexLabels.innerHTML = '';
  state.colors.forEach(function(c, i) {
    var swatch = document.createElement('div');
    swatch.className = 'swatch';
    swatch.style.background = c.hex;
    swatch.draggable = true;
    swatch.dataset.index = i;

    var input = document.createElement('input');
    input.type = 'color';
    input.className = 'color-input';
    input.value = c.hex;
    input.addEventListener('input', function(idx, e) { updateColor(idx, e.target.value); }.bind(null, i));

    var delBtn = document.createElement('button');
    delBtn.className = 'delete-btn';
    delBtn.textContent = '\u00d7';
    delBtn.addEventListener('click', function(idx, e) { e.stopPropagation(); removeColor(idx); }.bind(null, i));

    swatch.appendChild(input);
    swatch.appendChild(delBtn);
    swatch.addEventListener('dragstart', dragStart);
    swatch.addEventListener('dragover', dragOver);
    swatch.addEventListener('drop', dragDrop);
    swatch.addEventListener('dragend', dragEnd);
    swatch.addEventListener('touchstart', touchDragStart, {passive: false});
    swatch.addEventListener('touchmove', touchDragMove, {passive: false});
    swatch.addEventListener('touchend', touchDragEnd);
    paletteRow.appendChild(swatch);

    var label = document.createElement('div');
    label.className = 'hex-label';
    label.textContent = c.hex;
    hexLabels.appendChild(label);
  });
  updateEditUI();
}

function updateColor(index, hex) {
  state.colors[index].hex = hex;
  var swatch = paletteRow.children[index];
  if (swatch) {
    swatch.style.background = hex;
    var input = swatch.querySelector('.color-input');
    if (input) input.value = hex;
  }
  var labels = hexLabels.querySelectorAll('.hex-label');
  if (labels[index]) labels[index].textContent = hex;
  saveState();
}

function removeColor(index) {
  if (state.colors.length <= 2) return;
  state.colors.splice(index, 1);
  renderPalette();
  saveState();
}

function addColor() {
  if (state.colors.length >= 8) return;
  state.colors.push({ hex: '#ffffff' });
  renderPalette();
  saveState();
}

function dragStart(e) {
  if (!state.editMode) { e.preventDefault(); return; }
  dragSrcIndex = +this.dataset.index;
  this.classList.add('dragging');
  e.dataTransfer.effectAllowed = 'move';
  e.dataTransfer.setData('text/plain', '');
}
function dragOver(e) {
  if (!state.editMode) return;
  e.preventDefault();
  e.dataTransfer.dropEffect = 'move';
}
function dragDrop(e) {
  if (!state.editMode) return;
  e.stopPropagation();
  var targetIdx = +this.dataset.index;
  if (dragSrcIndex !== null && dragSrcIndex !== targetIdx) {
    var moved = state.colors.splice(dragSrcIndex, 1)[0];
    state.colors.splice(targetIdx, 0, moved);
    renderPalette();
    saveState();
  }
  dragSrcIndex = null;
}
function dragEnd(e) {
  this.classList.remove('dragging');
  dragSrcIndex = null;
}


// Touch drag support for mobile swatch reordering
var touchDragData = { el: null, startX: 0, startY: 0, clone: null, startIdx: -1 };

function touchDragStart(e) {
  if (!state.editMode) return;
  var touch = e.touches[0];
  touchDragData.el = this;
  touchDragData.startX = touch.clientX;
  touchDragData.startY = touch.clientY;
  touchDragData.startIdx = +this.dataset.index;
  this.style.opacity = '0.5';
  this.style.transition = 'none';
}

function touchDragMove(e) {
  if (!touchDragData.el) return;
  e.preventDefault();
  var touch = e.touches[0];
  var el = touchDragData.el;
  var dx = touch.clientX - touchDragData.startX;
  el.style.transform = 'translateX(' + dx + 'px)';
  el.style.zIndex = '10';

  // Find target swatch under finger
  var target = document.elementFromPoint(touch.clientX, touch.clientY);
  if (target) {
    var swatch = target.closest ? target.closest('.swatch') : null;
    if (swatch && swatch !== el) {
      var targetIdx = +swatch.dataset.index;
      if (targetIdx !== touchDragData.startIdx && touchDragData.startIdx >= 0) {
        var moved = state.colors.splice(touchDragData.startIdx, 1)[0];
        state.colors.splice(targetIdx, 0, moved);
        touchDragData.startIdx = targetIdx;
        renderPalette();
        saveState();
        // Re-bind the active touch element
        var newEl = paletteRow.children[targetIdx];
        if (newEl) {
          touchDragData.el = newEl;
          newEl.style.opacity = '0.5';
          newEl.style.transition = 'none';
        }
      }
    }
  }
}

function touchDragEnd(e) {
  if (!touchDragData.el) return;
  var el = touchDragData.el;
  el.style.opacity = '';
  el.style.transform = '';
  el.style.transition = '';
  el.style.zIndex = '';
  touchDragData = { el: null, startX: 0, startY: 0, clone: null, startIdx: -1 };
}

// Edit mode
function updateEditUI() {
  if (state.editMode) {
    document.body.classList.add('edit-mode');
    editToggle.classList.add('active');
    editToggle.innerHTML = '完成';
    addSwatchBtn.style.display = state.colors.length < 8 ? '' : 'none';
  } else {
    document.body.classList.remove('edit-mode');
    editToggle.classList.remove('active');
    editToggle.innerHTML = '编辑';
    addSwatchBtn.style.display = 'none';
  }
}

editToggle.addEventListener('click', function() {
  state.editMode = !state.editMode;
  updateEditUI();
  saveState();
});
addSwatchBtn.addEventListener('click', addColor);

// Export
function drawPaletteStrip(ctx, colors, x, y, totalW, swatchH) {
  var n = colors.length;
  var swatchW = totalW / n;
  colors.forEach(function(c, i) {
    var sx = x + i * swatchW;
    ctx.fillStyle = c.hex;
    if (n === 1) {
      roundRect(ctx, sx, y, swatchW, swatchH, 6);
      ctx.fill();
    } else {
      ctx.fillRect(sx, y, swatchW, swatchH);
    }
    ctx.fillStyle = '#888';
    ctx.font = '11px monospace';
    ctx.textAlign = 'center';
    ctx.fillText(c.hex, sx + swatchW / 2, y + swatchH + 16);
  });
}

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

function exportImage(type) {
  if (!state.imageDataUrl || state.colors.length === 0) return;
  var img = new Image();
  img.onload = function() {
    var canvas = document.createElement('canvas');
    var ctx = canvas.getContext('2d');
    var paletteH = 80, gap = 40, pad = 40, labelH = 20;

    if (type === 'both') {
      var imgW = Math.min(img.width, 600);
      var imgH = Math.round(img.height * (imgW / img.width));
      var totalW = Math.max(imgW, pad * 2 + 200);
      var totalH = pad + imgH + gap + paletteH + labelH + pad;
      canvas.width = totalW;
      canvas.height = totalH;
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, totalW, totalH);
      var imgX = Math.round((totalW - imgW) / 2);
      ctx.drawImage(img, imgX, pad, imgW, imgH);
      drawPaletteStrip(ctx, state.colors, pad, pad + imgH + gap, totalW - pad * 2, paletteH);
    } else {
      var totalW2 = pad * 2 + 200;
      var totalH2 = pad * 2 + paletteH + labelH;
      canvas.width = totalW2;
      canvas.height = totalH2;
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, totalW2, totalH2);
      drawPaletteStrip(ctx, state.colors, pad, pad, totalW2 - pad * 2, paletteH);
    }

    canvas.toBlob(function(blob) {
      var url = URL.createObjectURL(blob);
      var a = document.createElement('a');
      a.href = url;
      a.download = type === 'both' ? 'palette-with-image.png' : 'palette-only.png';
      a.click();
      URL.revokeObjectURL(url);
    });
  };
  img.src = state.imageDataUrl;
}

exportBoth.addEventListener('click', function() { exportImage('both'); });
exportPalette.addEventListener('click', function() { exportImage('palette-only'); });

// Init
if (loadState()) {
  if (state.imageDataUrl) {
    uploadThumb.src = state.imageDataUrl;
    uploadPreview.style.display = 'block';
    paletteCard.style.display = 'block';
    exportCard.style.display = 'block';
    renderPalette();
  }
}
updateEditUI();




