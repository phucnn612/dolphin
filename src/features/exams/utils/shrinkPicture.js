const LONGEST = 1600; // twice the width of the paper on screen: sharp there, also when enlarged

/** A question's picture made no larger than it is ever shown. Kept as it is when that saves little. */
export async function shrinkPicture(data) {
  if (!/^data:image\/(?:png|jpe?g|webp);/.test(data)) return data; // a GIF may move
  const canvas = document.createElement('canvas');
  try {
    const picture = await createImageBitmap(await (await fetch(data)).blob());
    const scale = Math.min(1, LONGEST / Math.max(picture.width, picture.height));
    canvas.width = Math.max(1, Math.round(picture.width * scale));
    canvas.height = Math.max(1, Math.round(picture.height * scale));
    const context = canvas.getContext('2d');
    context.imageSmoothingQuality = 'high';
    context.drawImage(picture, 0, 0, canvas.width, canvas.height);
    picture.close();
    // A browser that cannot write WebP answers with a PNG, which is fine too.
    const smaller = canvas.toDataURL('image/webp', .9);
    return smaller.length < data.length * .9 ? smaller : data;
  } catch { return data; } finally { canvas.width = canvas.height = 0; }
}
