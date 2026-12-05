// Feature 2: High-Resolution Collage & Contact Sheet Layout Engine + Canvas Renderer

export function computeCollageCells(layout, width, height, gap = 16) {
  const pad = gap;
  const innerW = Math.max(100, width - pad * 2);
  const innerH = Math.max(100, height - pad * 2);

  if (layout === "hero3") {
    const heroW = Math.round((innerW - gap) * 0.64);
    const sideW = innerW - gap - heroW;
    const cellH = (innerH - gap * 2) / 3;
    return [
      { x: pad, y: pad, w: heroW, h: innerH },
      { x: pad + heroW + gap, y: pad, w: sideW, h: cellH },
      { x: pad + heroW + gap, y: pad + cellH + gap, w: sideW, h: cellH },
      { x: pad + heroW + gap, y: pad + (cellH + gap) * 2, w: sideW, h: cellH }
    ];
  }

  let cols = 2, rows = 2;
  if (layout === "3x2") { cols = 3; rows = 2; }
  else if (layout === "3x3") { cols = 3; rows = 3; }

  const cellW = (innerW - gap * (cols - 1)) / cols;
  const cellH = (innerH - gap * (rows - 1)) / rows;
  const cells = [];
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      cells.push({
        x: pad + c * (cellW + gap),
        y: pad + r * (cellH + gap),
        w: cellW,
        h: cellH
      });
    }
  }
  return cells;
}

export function computeCoverDrawRect(srcW, srcH, dstW, dstH) {
  const srcRatio = srcW / (srcH || 1);
  const dstRatio = dstW / (dstH || 1);
  let sx = 0, sy = 0, sw = srcW, sh = srcH;
  if (srcRatio > dstRatio) {
    sw = srcH * dstRatio;
    sx = (srcW - sw) / 2;
  } else {
    sh = srcW / dstRatio;
    sy = (srcH - sh) / 2;
  }
  return { sx, sy, sw, sh };
}

function roundRectPath(ctx, x, y, w, h, r) {
  const rad = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.arcTo(x + w, y, x + w, y + h, rad);
  ctx.arcTo(x + w, y + h, x, y + h, rad);
  ctx.arcTo(x, y + h, x, y, rad);
  ctx.arcTo(x, y, x + w, y, rad);
  ctx.closePath();
}

export function renderCollageCanvas({
  canvas,
  images, // [{ img, label }]
  layout = "2x2",
  width = 1800,
  height = 1800,
  gap = 18,
  radius = 18,
  bg = "#07080d",
  showLabels = false
}) {
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, width, height);

  const cells = computeCollageCells(layout, width, height, gap);
  for (let i = 0; i < cells.length; i++) {
    const cell = cells[i];
    const entry = images[i];
    ctx.save();
    roundRectPath(ctx, cell.x, cell.y, cell.w, cell.h, radius);
    ctx.clip();

    if (entry && entry.img && (entry.img.naturalWidth || entry.img.width)) {
      const sw0 = entry.img.naturalWidth || entry.img.width;
      const sh0 = entry.img.naturalHeight || entry.img.height;
      const { sx, sy, sw, sh } = computeCoverDrawRect(sw0, sh0, cell.w, cell.h);
      ctx.drawImage(entry.img, sx, sy, sw, sh, cell.x, cell.y, cell.w, cell.h);
    } else {
      ctx.fillStyle = "rgba(255,255,255,0.05)";
      ctx.fillRect(cell.x, cell.y, cell.w, cell.h);
    }

    if (showLabels && entry && entry.label) {
      const barH = Math.max(28, Math.round(cell.h * 0.085));
      ctx.fillStyle = "rgba(0,0,0,0.62)";
      ctx.fillRect(cell.x, cell.y + cell.h - barH, cell.w, barH);
      ctx.fillStyle = "#ffffff";
      ctx.font = `600 ${Math.round(barH * 0.48)}px system-ui, sans-serif`;
      ctx.textBaseline = "middle";
      ctx.fillText(entry.label.slice(0, 42), cell.x + 12, cell.y + cell.h - barH / 2);
    }
    ctx.restore();
  }
  return canvas;
}
