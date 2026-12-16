import { mkdir, writeFile } from 'node:fs/promises';
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';

const directory = new URL('../public/beispiel/', import.meta.url);
await mkdir(directory, { recursive: true });

const chapters = [
  {
    file: 'der-aufbruch.pdf', name: 'Der Aufbruch', numeral: 'I',
    sections: [
      ['Der Aufbruch', 'Vom leisen Anfang eines Tages', [
        'Am frühen Morgen hatte der Weg noch keine Farbe. Erst als ich das Dorf hinter mir ließ, begann das Licht am Rand der Felder zu stehen. Ein Rest Nacht hing zwischen den Erlen, und die Wiesen leuchteten dort, wo der Tau die Gräser schwer gemacht hatte.',
        'Ich ging langsam. Es war einer jener Tage, an denen man den ersten Schritt nicht von den folgenden unterscheiden kann. Hinter einer Biegung öffnete sich das Tal. Kein Geräusch blieb lange bei mir, nur das leise Schlagen meiner Schritte auf dem alten Kies.',
        'In der Tasche trug ich ein Notizbuch, aber noch wollte ich nichts festhalten. Der Morgen sollte zuerst selbst zu Wort kommen.',
      ]],
      ['Am Waldrand', 'Wo das offene Land endet', [
        'Unter den Bäumen änderte sich der Takt. Der Weg war weich vom letzten Regen, die Geräusche kamen aus anderen Richtungen. Über mir strich Wind durch die Kronen; weiter unten fiel ein Tropfen nach dem anderen in das Laub.',
        'Ich blieb an einer Waldlichtung stehen. Ein heller Saum umgab die Stämme, als hätte jemand mit einem feinen Bleistift ihre Umrisse nachgezogen. Dahinter, fast ohne Übergang, begann das tiefe Grün.',
        'Hier war nichts still, nur leise. Es dauerte, bis ich den Unterschied hörte.',
      ]],
      ['Die alte Brücke', 'Eine kleine Übung im Innehalten', [
        'Die Brücke bestand aus zwei Balken und einer Reihe schmaler Bretter. Das Wasser darunter war so klar, dass ich nicht sagen konnte, ob die hellen Steine im Bach lagen oder sich nur in ihm spiegelten.',
        'Jenseits des Baches stieg der Pfad wieder an. Ich hätte weitergehen können, doch für eine Weile war es genug, einfach auf der Brücke zu stehen. Die Strömung nahm ein Blatt mit und drehte es, ehe es hinter der nächsten Biegung verschwand.',
      ]],
    ],
  },
  {
    file: 'ueber-dem-tal.pdf', name: 'Über dem Tal', numeral: 'II',
    sections: [
      ['Über dem Tal', 'Ein anderer Blick auf denselben Weg', [
        'Kurz vor der Anhöhe lichteten sich die Bäume. Zwischen zwei Felsen ließ sich das Dorf wieder erkennen, viel kleiner als am Morgen. Der Kirchturm stand nicht mehr vor dem Himmel, sondern mitten in einem Meer von Grün.',
        'Ich setzte mich auf einen flachen Stein und sah den Wolken zu. Ihre Schatten wanderten nacheinander über die Felder, ohne sich an deren Grenzen zu halten. Nur dort oben konnte man sehen, wie schnell sie eigentlich zogen.',
        'Lange hatte ich geglaubt, dass ein Weg nur dann etwas änderte, wenn er weit genug führte. Heute war ich kaum eine Handbreit auf der Karte gegangen.',
      ]],
      ['Rückweg', 'Das Licht von der anderen Seite', [
        'Auf dem Rückweg sah ich manche Dinge zum ersten Mal. Die niedrige Mauer zum Beispiel, die am Morgen noch im Schatten gelegen hatte. Eine Eidechse ruhte auf ihr und rührte sich auch dann nicht, als ich unmittelbar daneben vorbeikam.',
        'Der Bach klang in dieser Richtung lauter. Auf seinem Wasser lag nun Sonne. Wo die Brücke eine dunkle Linie warf, schwammen die Blätter nacheinander hindurch und tauchten leuchtend wieder auf.',
      ]],
      ['Wieder zu Hause', 'Eine letzte Zeile im Notizbuch', [
        'Als ich die Haustür öffnete, war das Haus noch kühl. Ich legte das Notizbuch auf den Tisch und schrieb den Namen des Weges auf, dann das Datum. Darunter blieb die Seite frei.',
        'Aus der Küche konnte ich den Baum am Hoftor sehen. Sein Schatten reichte schon bis zur Tür, aber in den oberen Blättern stand noch Licht.',
        'Manchmal ist ein Tag lang genug, dass man nichts von ihm mitnehmen muss.',
      ]],
    ],
  },
];

const paper = rgb(.969, .947, .902);
const light = rgb(.988, .975, .949);
const ink = rgb(.153, .219, .184);
const muted = rgb(.36, .399, .344);
const olive = rgb(.46, .51, .38);
const copper = rgb(.67, .42, .25);
const width = 528;
const height = 672;

for (const [chapterIndex, chapter] of chapters.entries()) {
  const document = await PDFDocument.create();
  document.setTitle(`Wanderungen im Morgenlicht – ${chapter.name}`);
  document.setAuthor('Leseatelier');
  document.setLanguage('de');
  const regular = await document.embedFont(StandardFonts.TimesRoman);
  const italic = await document.embedFont(StandardFonts.TimesRomanItalic);
  const small = await document.embedFont(StandardFonts.Helvetica);
  const addPage = (color) => {
    const page = document.addPage([width, height]);
    page.drawRectangle({ width, height, color });
    return page;
  };
  const center = (page, text, y, size, font, color = ink) => {
    page.drawText(text, { x: (width - font.widthOfTextAtSize(text, size)) / 2, y, size, font, color });
  };
  const cover = addPage(paper);
  cover.drawRectangle({ x: 27, y: 27, width: width - 54, height: height - 54, borderColor: olive, borderWidth: .75, borderOpacity: .5 });
  cover.drawRectangle({ x: 33, y: 33, width: width - 66, height: height - 66, borderColor: olive, borderWidth: .5, borderOpacity: .35 });
  center(cover, 'L E S E A T E L I E R   /   E D I T I O N', 588, 9.5, small, muted);
  center(cover, chapterIndex ? 'Über dem Tal' : 'Wanderungen', 506, 42, regular);
  center(cover, chapterIndex ? 'Zweiter Teil' : 'im Morgenlicht', 458, chapterIndex ? 24 : 38, italic);
  center(cover, 'K L E I N E   W E G E   I N S   G R Ü N E', 409, 8, small, muted);

  cover.drawCircle({ x: 322, y: 333, size: 33, color: copper, opacity: .20, borderColor: copper, borderWidth: .8 });
  for (let layer = 0; layer < 9; layer++) {
    const points = [];
    for (let x = 70; x <= 458; x += 2) {
      const taper = Math.sin(Math.PI * (x - 70) / 388) ** .4;
      const wave = 33 * Math.sin((x + layer * 9) / 62) + 10 * Math.sin((x - layer * 7) / 27);
      points.push({ x, y: 228 + layer * 9 + wave * taper + chapterIndex * 12 });
    }
    for (let j = 1; j < points.length; j++) {
      cover.drawLine({ start: points[j - 1], end: points[j], thickness: layer === 8 ? 1.15 : .65, color: olive, opacity: .40 + layer * .05 });
    }
  }
  for (const [x, y, size] of [[121, 253, 31], [138, 254, 19], [390, 249, 30], [407, 245, 20], [421, 249, 31]]) {
    cover.drawLine({ start: { x, y }, end: { x, y: y + size }, thickness: .8, color: ink });
    for (let i = 0; i < 3; i++) {
      const tip = y + size - i * size / 5;
      const span = size * (.16 + i * .06);
      for (const direction of [-1, 1]) {
        cover.drawLine({ start: { x, y: tip }, end: { x: x + span * direction, y: tip - size * .29 }, thickness: .7, color: ink });
      }
    }
  }
  center(cover, chapter.numeral, 139, 20, regular, copper);
  center(cover, 'E I N   B E I S P I E L B U C H', 91, 8, small, muted);

  for (const [index, [title, subtitle, paragraphs]] of chapter.sections.entries()) {
    const page = addPage(light);
    center(page, 'W A N D E R U N G E N   I M   M O R G E N L I C H T', 614, 7.7, small, muted);
    page.drawLine({ start: { x: 63, y: 595 }, end: { x: 465, y: 595 }, color: olive, opacity: .45, thickness: .6 });
    center(page, `${chapter.numeral}  /  ${String(index + 1).padStart(2, '0')}`, 545, 11, small, copper);
    center(page, title, 496, 40, regular);
    center(page, subtitle, 464, 15, italic, muted);
    page.drawLine({ start: { x: 241, y: 436 }, end: { x: 287, y: 436 }, color: copper, opacity: .8, thickness: .7 });
    let y = 394;
    for (const paragraph of paragraphs) {
      page.drawText(paragraph, { x: 72, y, font: regular, size: 16, color: ink, maxWidth: 384, lineHeight: 25 });
      let lines = 1;
      let line = '';
      for (const word of paragraph.split(' ')) {
        const extended = line.length ? `${line} ${word}` : word;
        if (regular.widthOfTextAtSize(extended, 16) > 384) { lines++; line = word; }
        else line = extended;
      }
      y -= lines * 25 + 16;
    }
    center(page, `${chapterIndex * 4 + index + 2}`, 49, 11, italic, muted);
  }
  await writeFile(new URL(chapter.file, directory), await document.save());
}
