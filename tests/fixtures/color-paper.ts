import { Resvg } from '@resvg/resvg-js';
import { PDFDocument, rgb, StandardFonts } from 'pdf-lib';

const panorama = (scanned: boolean) => new Resvg(`<svg xmlns="http://www.w3.org/2000/svg" width="528" height="${scanned ? 672 : 190}" viewBox="0 0 528 ${scanned ? 672 : 190}">
  <rect width="528" height="${scanned ? 672 : 190}" fill="${scanned ? '#f5eddc' : '#9fdde5'}"/>
  <g transform="translate(0 ${scanned ? 368 : 0})">
    <rect width="528" height="190" fill="#9fdde5"/>
    <circle cx="401" cy="52" r="31" fill="#f3a544"/>
    <path d="M0 133L106 48l84 75 84-94 172 141 82-60v80H0z" fill="#7770a7"/>
    <path d="M0 173l144-50 86 31 108-87 190 96v27H0z" fill="#207f70"/>
    <path d="M0 190l183-43 150 30 55-25 140 27v11z" fill="#3ba5af"/>
  </g>
  ${scanned ? '<text x="44" y="115" font-family="sans-serif" font-size="44" fill="#302b28">Talstudie</text><text x="48" y="159" font-family="sans-serif" font-size="18" fill="#524948">Eingescannte Bildseite</text>' : ''}
</svg>`).render().asPng();

export async function makeColorProof() {
  const document = await PDFDocument.create();
  document.setTitle('Farbtafeln – Landschaft und Höhenprofil');
  const portrait: [number, number] = [528, 672];
  const body = await document.embedFont(StandardFonts.Helvetica);
  const title = await document.embedFont(StandardFonts.TimesRoman);
  const text = rgb(.12, .15, .16);
  const photo = await document.embedPng(panorama(false));
  const scan = await document.embedPng(panorama(true));
  const page = document.addPage(portrait);
  page.drawText('Landschaft im Licht', { x: 48, y: 578, size: 37, font: title, color: text });
  page.drawText('Rasterillustration: Tal und Abendsonne', { x: 50, y: 529, size: 17, font: body, color: text });
  page.drawImage(photo, { x: 50, y: 317, width: 428, height: 154 });
  page.drawText('Gelb, Violett und Türkis bleiben erhalten.', { x: 50, y: 278, size: 15, font: body, color: text });
  page.drawText('01  /  Landschaft', { x: 50, y: 63, size: 13, font: body, color: text });

  const vectors = document.addPage(portrait);
  vectors.drawRectangle({ width: 528, height: 672, color: rgb(.97, .95, .92) });
  vectors.drawText('Höhenprofil', { x: 48, y: 578, size: 37, font: title, color: text });
  vectors.drawText('Vektorgrafik   /   Höhenmeter', { x: 50, y: 529, size: 17, font: body, color: text });
  const series = [
    { name: 'Tal', x: 64, height: 78, color: rgb(.10, .58, .50) },
    { name: 'Wald', x: 202, height: 138, color: rgb(.43, .32, .73) },
    { name: 'Kamm', x: 340, height: 202, color: rgb(.94, .46, .22) },
  ];
  for (const { name, x, height, color } of series) {
    vectors.drawRectangle({ x, y: 249, width: 107, height, color });
    vectors.drawText(name, { x, y: 215, size: 16, font: body, color: text });
  }
  vectors.drawRectangle({ x: 64, y: 166, width: 14, height: 14, color: rgb(.94, .94, .94) });
  vectors.drawRectangle({ x: 88, y: 166, width: 14, height: 14, color: rgb(.03, .03, .03) });
  vectors.drawText('Auch neutrale Grafikelemente behalten ihren Ton.', { x: 115, y: 165, size: 13, font: body, color: text });
  vectors.drawText('02  /  Höhenprofil', { x: 50, y: 63, size: 13, font: body, color: text });
  document.addPage(portrait).drawImage(scan, { x: 0, y: 0, width: 528, height: 672 });
  const closing = document.addPage(portrait);
  closing.drawText('Bildseiten und Text', { x: 48, y: 578, size: 36, font: title, color: text });
  closing.drawText('Der Scan links bleibt als Ganzes unverändert.', { x: 50, y: 529, size: 17, font: body, color: text });
  return document.save();
}
