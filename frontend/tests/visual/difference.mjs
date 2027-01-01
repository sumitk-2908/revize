import sharp from "sharp";

// Compare in CSS pixels, preserving added/removed rows when page heights differ.
export async function difference(dir, file) {
  const [a, b] = await Promise.all(
    ["before", "after"].map((side) =>
      sharp(dir + "/" + side + "/" + file)
        .removeAlpha()
        .raw()
        .toBuffer({ resolveWithObject: true }),
    ),
  );
  const width = a.info.width;
  if (width !== b.info.width) throw Error("Different viewport widths: " + file);
  const height = Math.max(a.info.height, b.info.height);
  const pixels = Buffer.alloc(width * height * 3);
  let changed = 0;
  for (let i = 0; i < pixels.length; i += 3) {
    if (
      i >= a.data.length ||
      i >= b.data.length ||
      Math.abs(a.data[i] - b.data[i]) > 16 ||
      Math.abs(a.data[i + 1] - b.data[i + 1]) > 16 ||
      Math.abs(a.data[i + 2] - b.data[i + 2]) > 16
    ) {
      pixels[i] = 255;
      pixels[i + 1] = 75;
      pixels[i + 2] = 43;
      changed++;
    } else {
      pixels.fill(28 + Math.round(b.data[i + 1] * 0.28), i, i + 3);
    }
  }
  await sharp(pixels, { raw: { width, height, channels: 3 } })
    .png()
    .toFile(dir + "/diff/" + file);
  return +((100 * changed) / (width * height)).toFixed(2);
}
