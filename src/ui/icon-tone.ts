const SIZE = 16;

export function fitIcon(image: HTMLImageElement): void {
  const canvas = document.createElement('canvas');
  canvas.width = SIZE;
  canvas.height = SIZE;
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (!context) return;
  try {
    context.drawImage(image, 0, 0, SIZE, SIZE);
    const { data } = context.getImageData(0, 0, SIZE, SIZE);
    let solid = 0;
    let bright = 0;
    for (let at = 0; at < data.length; at += 4) {
      if (data[at + 3]! < 128) continue;
      solid++;
      if (Math.max(data[at]!, data[at + 1]!, data[at + 2]!) > 72) bright++;
    }
    image.classList.toggle('is-dark-icon', solid > 0 && bright / solid < 0.06);
  } catch {}
}
