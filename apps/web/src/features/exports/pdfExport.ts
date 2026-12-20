/**
 * Builds a compact image-backed PDF from browser-rendered A4 canvases.
 * Canvas text uses the device's available fonts (including Indic fallbacks),
 * so guest names remain readable without shipping a server-side font file.
 */
const encoder = new TextEncoder();

function ascii(value: string): Uint8Array {
  return encoder.encode(value);
}

function join(parts: Uint8Array[]): Uint8Array {
  const length = parts.reduce((total, part) => total + part.length, 0);
  const output = new Uint8Array(length);
  let offset = 0;
  for (const part of parts) {
    output.set(part, offset);
    offset += part.length;
  }
  return output;
}

function jpegBytes(canvas: HTMLCanvasElement): Promise<Uint8Array> {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (!blob) {
        reject(new Error("The browser could not render this PDF page."));
        return;
      }
      void blob.arrayBuffer().then((buffer) => resolve(new Uint8Array(buffer))).catch(reject);
    }, "image/jpeg", 0.88);
  });
}

/** One JPEG XObject per page keeps the PDF small and preserves Unicode glyphs drawn by the browser. */
export async function canvasesToPdf(pages: HTMLCanvasElement[]): Promise<Blob> {
  if (pages.length < 1) throw new Error("An export needs at least one page.");
  if (pages.length > 100) throw new Error("This export is too large to fit in one PDF.");
  const images = await Promise.all(pages.map(async (canvas) => ({
    width: canvas.width,
    height: canvas.height,
    bytes: await jpegBytes(canvas),
  })));
  const objectCount = 2 + images.length * 3;
  const parts: Uint8Array[] = [
    ascii("%PDF-1.4\n"),
    new Uint8Array([0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a]),
  ];
  const offsets = new Array<number>(objectCount + 1).fill(0);
  let byteLength = parts.reduce((sum, item) => sum + item.length, 0);

  const addObject = (id: number, content: Uint8Array[]) => {
    offsets[id] = byteLength;
    const objectBytes = join([ascii(id + " 0 obj\n"), ...content, ascii("\nendobj\n")]);
    parts.push(objectBytes);
    byteLength += objectBytes.length;
  };

  const pageIds = images.map((_, index) => 3 + index * 3);
  addObject(1, [ascii("<< /Type /Catalog /Pages 2 0 R >>")]);
  addObject(2, [ascii("<< /Type /Pages /Kids [" + pageIds.map((id) => id + " 0 R").join(" ") + "] /Count " + images.length + " >>")]);

  images.forEach((image, index) => {
    const pageId = 3 + index * 3;
    const contentId = pageId + 1;
    const imageId = pageId + 2;
    const pageWidth = 595.28;
    const pageHeight = 841.89;
    addObject(pageId, [ascii(
      "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 " + pageWidth + " " + pageHeight +
      "] /Resources << /XObject << /Im1 " + imageId + " 0 R >> >> /Contents " + contentId + " 0 R >>"
    )]);
    const stream = ascii("q\n" + pageWidth + " 0 0 " + pageHeight + " 0 0 cm\n/Im1 Do\nQ");
    addObject(contentId, [
      ascii("<< /Length " + stream.length + " >>\nstream\n"),
      stream,
      ascii("\nendstream"),
    ]);
    addObject(imageId, [
      ascii("<< /Type /XObject /Subtype /Image /Width " + image.width + " /Height " + image.height +
        " /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length " + image.bytes.length + " >>\nstream\n"),
      image.bytes,
      ascii("\nendstream"),
    ]);
  });

  const xrefOffset = byteLength;
  const xref = [
    "xref",
    "0 " + (objectCount + 1),
    "0000000000 65535 f ",
    ...offsets.slice(1).map((offset) => String(offset).padStart(10, "0") + " 00000 n "),
    "trailer",
    "<< /Size " + (objectCount + 1) + " /Root 1 0 R >>",
    "startxref",
    String(xrefOffset),
    "%%EOF",
  ].join("\n") + "\n";
  parts.push(ascii(xref));

  // BlobPart requires an ArrayBuffer; Uint8Array's buffer may be ArrayBufferLike.
  const pdfBytes = join(parts);
  const pdfBuffer = new ArrayBuffer(pdfBytes.byteLength);
  new Uint8Array(pdfBuffer).set(pdfBytes);
  return new Blob([pdfBuffer], { type: "application/pdf" });
}
