import { readFile, writeFile } from 'node:fs/promises';
import { Resvg } from '@resvg/resvg-js';

const publicDir = new URL('../public/', import.meta.url);
const svg = await readFile(new URL('icon.svg', publicDir), 'utf8');
for (const [file, width, maskable] of [['icon-192.png', 192, false], ['icon-512.png', 512, false], ['icon-maskable.png', 512, true]]) {
  const source = maskable ? svg.replace('rx="96"', 'rx="0"') : svg;
  const icon = new Resvg(source, { fitTo: { mode: 'width', value: width } });
  await writeFile(new URL(file, publicDir), icon.render().asPng());
}
