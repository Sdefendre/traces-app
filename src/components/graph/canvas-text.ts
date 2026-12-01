import * as THREE from 'three';

const FONT_STACK = "'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif";

function truncateLine(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
): string {
  if (ctx.measureText(text).width <= maxWidth) return text;
  const ellipsis = '…';
  let end = text.length;
  while (end > 1 && ctx.measureText(text.slice(0, end).trimEnd() + ellipsis).width > maxWidth) {
    end -= 1;
  }
  return text.slice(0, Math.max(1, end)).trimEnd() + ellipsis;
}

function wrapLines(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  maxLines: number,
): string[] {
  const cleaned = text.trim().replace(/\s+/g, ' ');
  if (!cleaned) return [''];

  const words = cleaned.split(' ');
  const lines: string[] = [];
  let current = '';

  for (let i = 0; i < words.length; i += 1) {
    const word = words[i];
    const candidate = current ? `${current} ${word}` : word;
    if (ctx.measureText(candidate).width <= maxWidth) {
      current = candidate;
      continue;
    }

    if (!current) {
      // Single long token exceeds maxWidth
      if (lines.length === maxLines - 1) {
        lines.push(truncateLine(ctx, word, maxWidth));
        return lines;
      }
      lines.push(truncateLine(ctx, word, maxWidth));
      continue;
    }

    if (lines.length === maxLines - 1) {
      const remainder = [current, ...words.slice(i)].join(' ');
      lines.push(truncateLine(ctx, remainder, maxWidth));
      return lines;
    }

    lines.push(current);
    current = word;
  }

  if (current) {
    lines.push(
      lines.length === maxLines - 1 ? truncateLine(ctx, current, maxWidth) : current,
    );
  }

  return lines.slice(0, maxLines);
}

/**
 * Render a 100% offline CanvasTexture for a ClusterCard title (at most 2 lines with ellipsis).
 * Callers must call `texture.dispose()` on unmount/regeneration.
 */
export function createCardTitleTexture(text: string): THREE.CanvasTexture {
  const width = 512;
  const height = 128;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;

  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.clearRect(0, 0, width, height);
    ctx.font = `600 40px ${FONT_STACK}`;
    ctx.fillStyle = '#ffffff';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.shadowColor = 'rgba(0, 0, 0, 0.45)';
    ctx.shadowBlur = 6;
    ctx.shadowOffsetY = 2;

    const maxTextWidth = width - 48;
    const lines = wrapLines(ctx, text, maxTextWidth, 2);
    const lineHeight = 50;
    const totalHeight = lines.length * lineHeight;
    const startY = Math.max(10, (height - totalHeight) / 2);

    lines.forEach((line, index) => {
      ctx.fillText(line, width / 2, startY + index * lineHeight);
    });
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.minFilter = THREE.LinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.generateMipmaps = false;
  texture.needsUpdate = true;
  return texture;
}

/**
 * Render a 100% offline CanvasTexture for a ClusterScene category header sprite.
 * Callers must call `texture.dispose()` on unmount/regeneration.
 */
export function createClusterHeaderTexture(
  title: string,
  accentColor: string,
): { texture: THREE.CanvasTexture; aspect: number } {
  const width = 512;
  const height = 128;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;

  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.clearRect(0, 0, width, height);
    ctx.font = `600 54px ${FONT_STACK}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    const label = truncateLine(ctx, title, width - 64);

    ctx.lineWidth = 8;
    ctx.lineJoin = 'round';
    ctx.strokeStyle = 'rgba(5, 5, 16, 0.85)';
    ctx.strokeText(label, width / 2, height / 2 - 4);

    ctx.fillStyle = '#f8fafc';
    ctx.fillText(label, width / 2, height / 2 - 4);

    // Subtle colored accent bar under the header
    const measured = Math.min(width - 96, Math.max(72, ctx.measureText(label).width * 0.55));
    ctx.fillStyle = accentColor;
    ctx.globalAlpha = 0.85;
    ctx.beginPath();
    ctx.roundRect((width - measured) / 2, height / 2 + 34, measured, 6, 3);
    ctx.fill();
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.minFilter = THREE.LinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.generateMipmaps = false;
  texture.needsUpdate = true;
  return { texture, aspect: width / height };
}
