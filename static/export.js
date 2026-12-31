// Writes highlights, underlines and notes into a copy of the PDF as real PDF annotations,
// so Adobe Acrobat / Preview show them as normal, editable comments.

export const COLORS = {
  yellow: { highlight: [1, 0.894, 0.361], underline: [0.878, 0.659, 0] },
  green: { highlight: [0.647, 0.937, 0.71], underline: [0.071, 0.631, 0.314] },
  blue: { highlight: [0.659, 0.78, 1], underline: [0.145, 0.388, 0.922] },
  pink: { highlight: [1, 0.706, 0.816], underline: [0.878, 0.251, 0.482] },
  key: { highlight: [0.776, 0.851, 1], underline: [0.145, 0.388, 0.922] }, // 划重点 marks
};

const f = (n) => Number(n.toFixed(2));

export async function buildAnnotatedPdf(pdfjsDoc, bytes, annotations) {
  const { PDFDocument, PDFName, PDFHexString, PDFString } = window.PDFLib;
  const doc = await PDFDocument.load(bytes, { ignoreEncryption: true, updateMetadata: false });
  const pages = doc.getPages();
  const ctx = doc.context;
  const viewports = new Map();
  const viewportFor = async (n) => {
    if (!viewports.has(n)) viewports.set(n, (await pdfjsDoc.getPage(n)).getViewport({ scale: 1 }));
    return viewports.get(n);
  };

  for (const a of annotations) {
    const byPage = new Map();
    for (const r of a.rects) byPage.set(r.p, [...(byPage.get(r.p) || []), r]);
    let first = true;
    for (const [p, rects] of byPage) {
      const page = pages[p - 1];
      if (!page) continue;
      const vp = await viewportFor(p);
      // QuadPoints order per the PDF spec: upper-left, upper-right, lower-left, lower-right
      const quads = rects.map((r) => {
        const x0 = r.x * vp.width, y0 = r.y * vp.height, x1 = (r.x + r.w) * vp.width, y1 = (r.y + r.h) * vp.height;
        return [...vp.convertToPdfPoint(x0, y0), ...vp.convertToPdfPoint(x1, y0), ...vp.convertToPdfPoint(x0, y1), ...vp.convertToPdfPoint(x1, y1)].map(f);
      });
      const xs = quads.flatMap((q) => [q[0], q[2], q[4], q[6]]);
      const ys = quads.flatMap((q) => [q[1], q[3], q[5], q[7]]);
      const rect = [Math.min(...xs) - 1, Math.min(...ys) - 1, Math.max(...xs) + 1, Math.max(...ys) + 1].map(f);
      const isUnderline = a.type === "underline";
      const color = (COLORS[a.color] || COLORS.yellow)[isUnderline ? "underline" : "highlight"];

      const ops = isUnderline
        ? `${color.join(" ")} RG 1.2 w ` + quads.map((q) => `${q[4]} ${q[5]} m ${q[6]} ${q[7]} l S`).join(" ")
        : `/GS0 gs ${color.join(" ")} rg ` + quads.map((q) => `${q[0]} ${q[1]} m ${q[2]} ${q[3]} l ${q[6]} ${q[7]} l ${q[4]} ${q[5]} l h f`).join(" ");
      const appearance = ctx.register(ctx.stream(ops, {
        Type: "XObject", Subtype: "Form", BBox: rect,
        Resources: { ExtGState: { GS0: { Type: "ExtGState", BM: "Multiply", CA: 1, ca: 1 } } },
      }));

      const note = first && a.note ? a.note : "";
      const annot = ctx.obj({
        Type: "Annot", Subtype: isUnderline ? "Underline" : "Highlight",
        Rect: rect, QuadPoints: quads.flat(), C: color, CA: 1, F: 4,
        AP: { N: appearance },
      });
      annot.set(PDFName.of("Contents"), PDFHexString.fromText(note));
      annot.set(PDFName.of("T"), PDFHexString.fromText("Focus Reader"));
      annot.set(PDFName.of("M"), PDFString.fromDate(new Date(a.createdAt || Date.now())));
      const annotRef = ctx.register(annot);
      if (note) {
        const popup = ctx.register(ctx.obj({ Type: "Annot", Subtype: "Popup", Rect: [rect[2], rect[3] - 120, rect[2] + 200, rect[3]], Parent: annotRef, Open: false }));
        annot.set(PDFName.of("Popup"), popup);
        page.node.addAnnot(annotRef);
        page.node.addAnnot(popup);
      } else {
        page.node.addAnnot(annotRef);
      }
      first = false;
    }
  }
  return doc.save();
}

export async function saveBytes(bytes, suggestedName) {
  const blob = new Blob([bytes], { type: "application/pdf" });
  if (window.showSaveFilePicker) {
    try {
      const handle = await window.showSaveFilePicker({
        suggestedName,
        types: [{ description: "PDF", accept: { "application/pdf": [".pdf"] } }],
      });
      const w = await handle.createWritable();
      await w.write(blob);
      await w.close();
      return "saved";
    } catch (e) {
      if (e.name === "AbortError") return "cancelled";
      // fall through to a normal download (e.g. picker blocked in this context)
    }
  }
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = suggestedName;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
  return "downloaded";
}
